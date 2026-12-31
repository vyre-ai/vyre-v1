// The sound of a huddle in the browser: my microphone, the audio mesh to the other people (lib/huddle-mesh.ts), the agent's voice (lib/speech.ts frames played through Web Audio) and the cut when a person talks over it.
// The browser's own pieces (the microphone, a peer connection, an audio context) are handed in, so the same code runs in the app and in the Chromium test, and a unit test drives it with fakes.
// Every message in and out goes through ctx.data: signals are `huddle.signal` actions, frames arrive on the `session.frames` stream. This file opens no socket and reads no clock.
import { createMesh } from "../../../../lib/huddle-mesh.ts";
import type { PeerLike, StreamLike } from "../../../../lib/huddle-mesh.ts";
import { SPEECH_SAMPLE_RATE, fromBase64 } from "../../../../lib/speech.ts";
import type { StreamHandle, SurfaceData } from "../surface.ts";
import type { HuddleRoom, Ice } from "./queries.ts";

export const FRAME_TYPES = ["hsig", "hroster", "haudio", "hcut", "hstart", "hend"] as const;

/** What of Web Audio the agent's voice needs. */
export interface SourceLike {
  buffer: unknown;
  onended: (() => void) | null;
  connect(to: unknown): unknown;
  start(at: number): void;
  stop(): void;
}
export interface AudioCtxLike {
  currentTime: number;
  destination: unknown;
  createBuffer(channels: number, length: number, rate: number): { copyToChannel(data: Float32Array, channel: number): void; duration: number };
  createBufferSource(): SourceLike;
  resume(): Promise<void>;
  close(): Promise<void>;
}
export interface AudioOut {
  /** One 100 ms frame of an agent's voice, as the socket carries it. */
  play(f: { who: string; requestId: string; seq: number; pcm: string }): void;
  /** A person talked over `who`: what is held and what is still coming from that voice is dropped. */
  cut(who: string): void;
  /** The server has sent all of this reply. */
  whole?(requestId: string): void;
  /** Sounds queued or playing now. */
  playing(): number;
  /** How loud what is playing right now is, 0 to 1: the line moves with it. */
  level(): number;
  close(): Promise<void>;
}

/** How far a voice got when it was stopped: seconds heard, and the whole reply in seconds when all of it had arrived. */
export interface CutAt { heard: number; total: number | null }

export function createAudioOut(ctx: AudioCtxLike, onCut?: (at: CutAt) => void): AudioOut {
  let next = 0;
  const live = new Map<SourceLike, string>();
  const cutAsk = new Set<string>();
  const owner = new Map<string, string>(); // request id -> who
  let loud: { from: number; to: number; level: number }[] = [];
  // the reply now being played: its frames' times, and whether the server said it has sent it all
  let reply = { id: "", spans: [] as [number, number][], whole: false };
  const tail = (): void => {
    if (!onCut || !reply.spans.some(([, to]) => to > ctx.currentTime)) return;
    let heard = 0, total = 0;
    for (const [from, to] of reply.spans) { total += to - from; heard += Math.max(0, Math.min(to, ctx.currentTime) - from); }
    onCut({ heard, total: reply.whole ? total : null });
  };
  return {
    play(f) {
      if (cutAsk.has(f.requestId)) return;
      owner.set(f.requestId, f.who);
      const bytes = fromBase64(f.pcm);
      const n = Math.floor(bytes.length / 2);
      if (n === 0) return;
      const pcm = new Float32Array(n);
      const view = new DataView(bytes.buffer, bytes.byteOffset, n * 2);
      for (let i = 0; i < n; i++) pcm[i] = view.getInt16(i * 2, true) / 32768;
      const buf = ctx.createBuffer(1, n, SPEECH_SAMPLE_RATE);
      buf.copyToChannel(pcm, 0);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      const at = Math.max(ctx.currentTime, next);
      src.start(at);
      next = at + buf.duration;
      if (reply.id !== f.requestId) reply = { id: f.requestId, spans: [], whole: false };
      reply.spans.push([at, next]);
      loud.push({ from: at, to: next, level: Math.min(1, Math.sqrt(pcm.reduce((sum, v) => sum + v * v, 0) / n) * 5) });
      live.set(src, f.requestId);
      src.onended = () => { live.delete(src); };
      void ctx.resume();
    },
    whole(requestId) { if (reply.id === requestId) reply.whole = true; },
    cut(who) {
      tail();
      reply = { id: "", spans: [], whole: false };
      for (const [req, w] of owner) if (w === who) cutAsk.add(req);
      for (const [src] of live) { src.onended = null; try { src.stop(); } catch (e) { void e; } }
      live.clear();
      loud = [];
      next = 0;
    },
    playing: () => live.size,
    level() {
      loud = loud.filter((x) => x.to > ctx.currentTime);
      const now = loud[0];
      return now && now.from <= ctx.currentTime ? now.level : 0;
    },
    close: () => ctx.close(),
  };
}

export interface MediaDeps {
  data: SurfaceData;
  /** my own id in the Space */
  me: string;
  /** Ask for the microphone. null: refused or none (the person still hears). */
  mic(): Promise<StreamLike | null>;
  newPeer(): PeerLike;
  /** The surface's clock (ctx.later): what the relay refresh waits on. The mesh reads no clock of its own. */
  later(ms: number, fn: () => void): () => void;
  audio: AudioOut;
  /** Play a person's stream; returns what stops it. */
  attach(who: string, stream: StreamLike): () => void;
  /** The room changed (the hroster frame). */
  onRoster(room: HuddleRoom): void;
  /** The relay credentials when I joined (from huddles.start); the first refresh comes at half of their life. */
  ice?: Ice | null;
  /** New credentials came (huddles.ice): the next link is made with these. */
  onIce?(ice: Ice): void;
  onError?(what: string, e: unknown): void;
}

export interface HuddleMedia {
  /** Open the frame stream, the microphone and the mesh, and reach everyone already here. */
  start(room: HuddleRoom): Promise<void>;
  /** Mute is the microphone track: nothing is sent while it is off. */
  setMuted(on: boolean): void;
  /** Close the links, stop the microphone and the voice, close the stream. */
  leave(): void;
  /** For a test and a status line. */
  links(): Record<string, string>;
}

interface Switch { enabled?: boolean; stop?: () => void }

export function createHuddleMedia(d: MediaDeps): HuddleMedia {
  let stream: StreamHandle | null = null;
  let mic: StreamLike | null = null;
  let mesh: ReturnType<typeof createMesh> | null = null;
  let huddleId = "";
  let closed = false;
  const detach = new Map<string, () => void>();
  const tracks = (): Switch[] => (mic ? (mic.getTracks() as Switch[]) : []);
  let muted = false;

  const onFrame = (f: unknown): void => {
    const o = (f ?? {}) as Record<string, unknown>;
    if (o["huddleId"] !== undefined && o["huddleId"] !== huddleId) return;
    switch (o["t"]) {
      case "hsig": void mesh?.signal(String(o["from"]), { kind: o["kind"] as "offer" | "answer" | "ice" | "bye", data: o["data"] }); break;
      case "hroster": d.onRoster(o["huddle"] as HuddleRoom); break;
      case "haudio": d.audio.play({ who: String(o["who"]), requestId: String(o["requestId"]), seq: Number(o["seq"]), pcm: String(o["pcm"]) }); break;
      case "hend": d.audio.whole?.(String(o["requestId"])); break;
      case "hcut": d.audio.cut(String(o["who"])); break;
      default: break;
    }
  };

  return {
    async start(room) {
      huddleId = room.huddleId;
      // the frames first, so no offer sent to me before I am listening is lost
      stream = d.data.stream("session.frames", { types: [...FRAME_TYPES] }, { frame: onFrame, state: () => undefined });
      try { mic = await d.mic(); } catch (e) { mic = null; d.onError?.("microphone", e); }
      if (closed) { for (const t of tracks()) t.stop?.(); return; }
      for (const t of tracks()) t.enabled = !muted;
      mesh = createMesh({
        me: d.me,
        stream: mic,
        send: async (to, s) => { await d.data.act("huddle.signal", { huddleId, to, kind: s.kind, ...(s.data !== undefined ? { data: s.data } : {}) }); },
        // the relay's credentials last 30 minutes: the mesh asks again at half of that and restarts each link's ICE with the new servers (lib/huddle-mesh.ts)
        clock: { setTimer: (ms, fn) => { const off = d.later(ms, fn); return { cancel: off }; } },
        ...(d.ice ? { iceTtl: d.ice.ttl } : {}),
        refreshIce: async () => {
          const r = (await d.data.act("huddle.ice", { huddleId })) as { ice?: Ice | null } | null;
          if (!r || !r.ice) return null;
          d.onIce?.(r.ice);
          return { config: { iceServers: r.ice.servers }, ttl: r.ice.ttl };
        },
        newPeer: d.newPeer,
        onRemote: (who, s) => { detach.get(who)?.(); detach.set(who, d.attach(who, s)); },
        onLink: (who, st) => { if (st === "closed") { detach.get(who)?.(); detach.delete(who); } },
        onError: (who, e) => d.onError?.("link " + who, e),
      });
      mesh.join(room.parties);
    },
    setMuted(on) {
      muted = on;
      for (const t of tracks()) t.enabled = !on;
    },
    leave() {
      if (closed) return;
      closed = true;
      mesh?.close();
      for (const t of tracks()) t.stop?.();
      for (const off of detach.values()) off();
      detach.clear();
      void d.audio.close().catch((e) => d.onError?.("audio", e));
      stream?.close();
    },
    links: () => mesh?.state() ?? {},
  };
}
