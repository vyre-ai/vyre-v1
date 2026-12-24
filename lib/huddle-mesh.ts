// The people's side of a huddle: every person's device connects straight to every other person's (a WebRTC mesh), so there is no media server and the audio never passes through the Space. Offers, answers and
// candidates travel as `huddles.signal` calls and `hsig` frames on the live socket every device already holds open. This file is the whole of the client's logic, with no import and no browser global: the
// browser's RTCPeerConnection and the microphone stream are handed in, so a test can drive it with anything that has the same shape, and the app and the Chromium test run the very same code.
// DECISION: a mesh, up to 4 people (6 links, 3 uploads each). Above that a mesh costs every device too much upload; the server says so plainly and a media server is a later step.
// DECISION: "perfect negotiation" (the polite peer is the one with the larger id), so two people who offer at the same moment settle without either giving up. Nobody needs to be "first".
// DECISION: agents are not peers. An agent's voice is made on the server and arrives as `haudio` frames (lib/speech.ts); it is mixed into the same output the people hear, not into the mesh.

export const HUDDLE_MAX_PEOPLE = 4;
/** The line a person is shown when the huddle is full. */
export const HUDDLE_FULL_LINE = "Huddles hold up to 4 people for now.";

export type SignalKind = "offer" | "answer" | "ice" | "bye";
export interface MeshSignal {
  kind: SignalKind;
  /** the session description or the candidate, exactly as the browser made it */
  data?: unknown;
}

// What of the browser the mesh touches, as structural types: the real RTCPeerConnection and MediaStream satisfy them.
export interface TrackLike {
  kind?: string;
}
export interface StreamLike {
  getTracks(): TrackLike[];
}
export interface PeerLike {
  connectionState: string;
  signalingState: string;
  localDescription: unknown;
  onnegotiationneeded: (() => void) | null;
  onicecandidate: ((e: { candidate: unknown }) => void) | null;
  ontrack: ((e: { streams: StreamLike[]; track: TrackLike }) => void) | null;
  onconnectionstatechange: (() => void) | null;
  addTrack(track: TrackLike, stream: StreamLike): unknown;
  /** New relay credentials for a connection that is up (RTCPeerConnection.setConfiguration), and a fresh look for a path with them (restartIce). */
  setConfiguration?(config: unknown): void;
  restartIce?(): void;
  /** Without a microphone a person still wants to hear: a receive-only audio line (this is also what makes the browser start the offer). */
  addTransceiver?(kind: string, init?: { direction: string }): unknown;
  setLocalDescription(d?: unknown): Promise<void>;
  setRemoteDescription(d: unknown): Promise<void>;
  addIceCandidate(c: unknown): Promise<void>;
  close(): void;
}
export interface MeshDeps {
  /** my own id */
  me: string;
  /** Send one signal to one person. A failure is the caller's to retry; the mesh does not wait on it. */
  send(to: string, s: MeshSignal): void | Promise<void>;
  /** A new connection to one person. In the browser: `() => new RTCPeerConnection({ iceServers })`. */
  newPeer(): PeerLike;
  /** My microphone, when I have one. A person without one still hears. */
  stream?: StreamLike | null;
  /** Someone's audio arrived (called once per person, with their stream). */
  onRemote(who: string, stream: StreamLike): void;
  /** A link changed: connecting, connected, failed, closed. */
  onLink?(who: string, state: string): void;
  onError?(who: string, e: unknown): void;
  /**
   * Fresh credentials for the Space's relay (huddles.ice, or the guest's ice op): the configuration to give each connection, and how many seconds they last. Called when half of the first credential's life has gone, and
   * then at half of each new one, so a call longer than a credential keeps its relay. `iceTtl` is the first credential's life.
   */
  refreshIce?(): Promise<{ config: unknown; ttl: number } | null>;
  iceTtl?: number;
  /** The clock the refresh waits on (kernel/src/clock: setTimer). Without one, nothing is refreshed. */
  clock?: { setTimer(ms: number, fn: () => void): { cancel(): void } };
  /** The shortest wait before asking again. Default one second. */
  refreshMinMs?: number;
}

interface Link {
  who: string;
  pc: PeerLike;
  polite: boolean;
  making: boolean;
  ignoring: boolean;
  heard: boolean;
  /** candidates that came before the offer they belong to */
  early: unknown[];
}

/** Who a person connects to when they join: every other person who is in the huddle, a guest who has joined too. Agents are not peers. */
export function meshPeers(parties: readonly { who: string; kind: string; state: string }[], me: string): string[] {
  return parties.filter((p) => (p.kind === "person" || p.kind === "outside") && p.state === "in" && p.who !== me).map((p) => p.who);
}

/** Can one more person take a seat? Counts the people in it and the guests who have been invited or have joined: each holds a seat. */
export function hasRoom(parties: readonly { kind: string; state: string }[]): boolean {
  return parties.filter((p) => (p.kind === "person" && p.state === "in") || (p.kind === "outside" && (p.state === "invited" || p.state === "in"))).length < HUDDLE_MAX_PEOPLE;
}

export function createMesh(d: MeshDeps) {
  const links = new Map<string, Link>();
  let closed = false;
  let timer: { cancel(): void } | null = null;
  const later = (ttl: number): void => {
    if (!d.refreshIce || !d.clock || closed) return;
    timer = d.clock.setTimer(Math.max(d.refreshMinMs ?? 1000, ttl * 500), () => void refresh());
  };
  async function refresh(): Promise<void> {
    if (closed || !d.refreshIce) return;
    try {
      const r = await d.refreshIce();
      if (r) {
        for (const l of links.values()) {
          l.pc.setConfiguration?.(r.config);
          l.pc.restartIce?.();
        }
        later(r.ttl);
      } else later(60);
    } catch (x) {
      d.onError?.("", x);
      later(60);
    }
  }
  if (d.iceTtl) later(d.iceTtl);

  function link(who: string): Link {
    const have = links.get(who);
    if (have) return have;
    const pc = d.newPeer();
    const l: Link = { who, pc, polite: d.me > who, making: false, ignoring: false, heard: false, early: [] };
    links.set(who, l);
    const mine = d.stream?.getTracks() ?? [];
    for (const t of mine) pc.addTrack(t, d.stream!);
    if (mine.length === 0) pc.addTransceiver?.("audio", { direction: "recvonly" });
    pc.onicecandidate = (e) => {
      if (e.candidate) void Promise.resolve(d.send(who, { kind: "ice", data: e.candidate })).catch((x) => d.onError?.(who, x));
    };
    pc.ontrack = (e) => {
      const s = e.streams[0];
      if (s) d.onRemote(who, s);
    };
    pc.onconnectionstatechange = () => d.onLink?.(who, pc.connectionState);
    pc.onnegotiationneeded = async () => {
      try {
        l.making = true;
        await pc.setLocalDescription();
        await d.send(who, { kind: "offer", data: pc.localDescription });
      } catch (x) {
        d.onError?.(who, x);
      } finally {
        l.making = false;
      }
    };
    return l;
  }

  return {
    /** Credentials came after the mesh was made: start the clock on them. */
    armIce(ttl: number): void {
      timer?.cancel();
      later(ttl);
    },
    /** I joined: reach every person already here. They answer; the mesh is whole when the last answer lands. */
    join(parties: readonly { who: string; kind: string; state: string }[]): void {
      for (const who of meshPeers(parties, d.me)) link(who);
    },
    /** A signal arrived from a person. */
    async signal(from: string, s: MeshSignal): Promise<void> {
      if (closed || from === d.me) return;
      if (s.kind === "bye") return this.leave(from);
      const l = link(from);
      const pc = l.pc;
      try {
        if (s.kind === "ice") {
          if (!l.heard) l.early.push(s.data);
          else
            await pc.addIceCandidate(s.data).catch((x) => {
              if (!l.ignoring) throw x;
            });
          return;
        }
        const offer = s.kind === "offer";
        // two offers at once: the polite peer takes back its own and answers, the impolite one ignores the other's
        const collision = offer && (l.making || pc.signalingState !== "stable");
        l.ignoring = !l.polite && collision;
        if (l.ignoring) return;
        await pc.setRemoteDescription(s.data);
        l.heard = true;
        for (const c of l.early.splice(0)) await pc.addIceCandidate(c).catch((x) => d.onError?.(from, x));
        if (offer) {
          await pc.setLocalDescription();
          await d.send(from, { kind: "answer", data: pc.localDescription });
        }
      } catch (x) {
        d.onError?.(from, x);
      }
    },
    /** A person left (or I am closing one link). */
    leave(who: string): void {
      const l = links.get(who);
      if (!l) return;
      links.delete(who);
      l.pc.onicecandidate = l.pc.ontrack = l.pc.onnegotiationneeded = l.pc.onconnectionstatechange = null;
      l.pc.close();
      d.onLink?.(who, "closed");
    },
    /** I am leaving: tell everyone, close every link. */
    close(): void {
      if (closed) return;
      closed = true;
      timer?.cancel();
      for (const who of [...links.keys()]) {
        void Promise.resolve(d.send(who, { kind: "bye" })).catch((x) => d.onError?.(who, x));
        this.leave(who);
      }
    },
    people: (): string[] => [...links.keys()],
    /** The links, for a test or a status line. */
    state: (): Record<string, string> => Object.fromEntries([...links].map(([w, l]) => [w, l.pc.connectionState])),
  };
}
