// The sound of a huddle with fakes for the browser: the mic, the peer connection, Web Audio and the frame stream. The real browser run is huddle.browser.test.ts.
import test from "node:test";
import assert from "node:assert/strict";
import { createAudioOut, createHuddleMedia } from "./media.ts";
import type { AudioCtxLike, SourceLike } from "./media.ts";
import { createModel } from "./model.ts";
import { callFromHuddle } from "./roster.ts";
import { sampleData } from "./sample.ts";
import { toBase64 } from "../../../../lib/speech.ts";
import { DataError } from "../provider/types.ts";
import type { PeerLike, StreamLike } from "../../../../lib/huddle-mesh.ts";
import type { StreamHandlers, SurfaceData } from "../surface.ts";
import type { HuddleRoom } from "./queries.ts";
import { text } from "./testkit.ts";
import { createTestClock } from "../clock.ts";

const ROOM: HuddleRoom = { huddleId: "hud1", threadId: "th1", state: "live", parties: [
  { who: "me", kind: "person", name: "Me", muted: false, speaking: false, state: "in" },
  { who: "bob", kind: "person", name: "Bob", muted: false, speaking: false, state: "in" },
  { who: "otto", kind: "agent", name: "Otto", muted: false, speaking: false, state: "in" },
] };
const pcm = (ms: number): string => toBase64(new Uint8Array((16000 * 2 * ms) / 1000));

function fakeAudio() {
  const started: { at: number; stopped: boolean; src: SourceLike }[] = [];
  const ctx: AudioCtxLike = {
    currentTime: 0, destination: {},
    createBuffer: (_c, len, rate) => ({ copyToChannel: () => undefined, duration: len / rate }),
    createBufferSource: () => { const src: SourceLike = { buffer: null, onended: null, connect: () => undefined, start: (at) => { started.push({ at, stopped: false, src }); }, stop: () => { const r = started.find((x) => x.src === src); if (r) r.stopped = true; } }; return src; },
    resume: async () => undefined, close: async () => undefined,
  };
  return { ctx, started };
}

function fakeData() {
  const acts: { a: string; input: unknown }[] = [];
  const streams: { name: string; input: unknown; on: StreamHandlers; closed: boolean }[] = [];
  const data = {
    get: async () => null, watch: () => () => undefined,
    act: async (a: string, input?: unknown) => { acts.push({ a, input }); return { ok: true }; },
    stream: (name: string, input: unknown, on: StreamHandlers) => { const s = { name, input, on, closed: false }; streams.push(s); return { send: () => undefined, close: () => { s.closed = true; } }; },
  } as unknown as SurfaceData;
  return { data, acts, streams };
}

function fakePeer(log: string[]): PeerLike {
  const p: Record<string, unknown> = { connectionState: "new", signalingState: "stable", localDescription: { type: "offer", sdp: "x" }, onnegotiationneeded: null, onicecandidate: null, ontrack: null, onconnectionstatechange: null,
    addTrack: () => { log.push("track"); queueMicrotask(() => (p["onnegotiationneeded"] as (() => void) | null)?.()); return {}; }, addTransceiver: () => ({}),
    setLocalDescription: async () => undefined, setRemoteDescription: async () => undefined, addIceCandidate: async () => undefined, close: () => { log.push("close"); } };
  return p as unknown as PeerLike;
}

test("the agent's voice is played a frame after a frame, in order, with no gap and no overlap", () => {
  const { ctx, started } = fakeAudio();
  const out = createAudioOut(ctx);
  for (let i = 0; i < 3; i++) out.play({ who: "otto", requestId: "r1", seq: i, pcm: pcm(100) });
  assert.equal(started.length, 3);
  assert.deepEqual(started.map((s) => Math.round(s.at * 1000)), [0, 100, 200]);
  assert.equal(out.playing(), 3);
});

test("a person talking over the agent cuts what is held, and the rest of that voice is dropped; a new line plays", () => {
  const { ctx, started } = fakeAudio();
  const out = createAudioOut(ctx);
  out.play({ who: "otto", requestId: "r1", seq: 0, pcm: pcm(100) });
  out.play({ who: "otto", requestId: "r1", seq: 1, pcm: pcm(100) });
  out.cut("otto");
  assert.equal(started.every((s) => s.stopped), true);
  assert.equal(out.playing(), 0);
  out.play({ who: "otto", requestId: "r1", seq: 2, pcm: pcm(100) });
  assert.equal(started.length, 2, "a late frame of the cut line is not played");
  out.play({ who: "otto", requestId: "r2", seq: 0, pcm: pcm(100) });
  assert.equal(started.length, 3, "the next thing the agent says does play");
});

test("talking over a voice tells how far it got: seconds heard, and the whole only when it all arrived", () => {
  const { ctx } = fakeAudio();
  const cuts: { heard: number; total: number | null }[] = [];
  const out = createAudioOut(ctx, (at) => cuts.push(at));
  const frame = (requestId: string, seq: number) => out.play({ who: "a", requestId, seq, pcm: pcm(1000) });
  frame("r1", 0); frame("r1", 1);
  (ctx as { currentTime: number }).currentTime = 0.5;
  out.cut("a");
  out.cut("a");
  frame("r2", 0); frame("r2", 1); out.whole!("r2");
  (ctx as { currentTime: number }).currentTime = 2;
  out.cut("a");
  assert.deepEqual(cuts, [{ heard: 0.5, total: null }, { heard: 1.5, total: 2 }]);
});

test("starting opens the frame stream first, reaches the people already here (not the agent), and sends the offer as huddle.signal", async () => {
  const { data, acts, streams } = fakeData();
  const log: string[] = [];
  const mic: StreamLike = { getTracks: () => [{ kind: "audio" }] };
  const media = createHuddleMedia({ later: () => () => undefined, data, me: "me", mic: async () => mic, newPeer: () => fakePeer(log), audio: createAudioOut(fakeAudio().ctx), attach: () => () => undefined, onRoster: () => undefined });
  await media.start(ROOM);
  assert.equal(streams[0]!.name, "session.frames");
  assert.deepEqual((streams[0]!.input as { types: string[] }).types.sort(), ["haudio", "hcut", "hend", "hroster", "hsig", "hstart"]);
  assert.deepEqual(Object.keys(media.links()), ["bob"]);
  await new Promise((r) => setImmediate(r));
  const offer = acts.find((a) => a.a === "huddle.signal");
  assert.deepEqual({ ...(offer!.input as object) }, { huddleId: "hud1", to: "bob", kind: "offer", data: { type: "offer", sdp: "x" } });
});

test("frames route: a signal to the mesh, a roster to the screen, the agent's audio to the speaker and a cut to it", async () => {
  const { data, acts, streams } = fakeData();
  const { ctx, started } = fakeAudio();
  const rosters: HuddleRoom[] = [];
  const media = createHuddleMedia({ later: () => () => undefined, data, me: "me", mic: async () => null, newPeer: () => fakePeer([]), audio: createAudioOut(ctx), attach: () => () => undefined, onRoster: (h) => rosters.push(h) });
  await media.start({ ...ROOM, parties: ROOM.parties.filter((p) => p.who !== "bob") });
  const on = streams[0]!.on;
  on.frame({ t: "hsig", huddleId: "hud1", from: "bob", kind: "offer", data: { type: "offer", sdp: "y" } });
  await new Promise((r) => setImmediate(r));
  assert.ok(acts.some((a) => a.a === "huddle.signal" && (a.input as { kind: string; to: string }).kind === "answer" && (a.input as { to: string }).to === "bob"), "an offer is answered");
  on.frame({ t: "hroster", huddleId: "hud1", huddle: ROOM });
  assert.equal(rosters.length, 1);
  on.frame({ t: "haudio", huddleId: "hud1", who: "otto", requestId: "r1", seq: 0, pcm: pcm(100) });
  assert.equal(started.length, 1);
  on.frame({ t: "hcut", huddleId: "hud1", who: "otto" });
  assert.equal(started[0]!.stopped, true);
  on.frame({ t: "haudio", huddleId: "other", who: "otto", requestId: "r9", seq: 0, pcm: pcm(100) });
  assert.equal(started.length, 1, "a frame of another huddle is not heard");
});

test("Mute switches the microphone off and on; Leave stops it, closes the links and the stream", async () => {
  const { data, streams } = fakeData();
  const log: string[] = [];
  const track = { kind: "audio", enabled: true, stop: () => { log.push("stop"); } };
  const media = createHuddleMedia({ later: () => () => undefined, data, me: "me", mic: async () => ({ getTracks: () => [track] }), newPeer: () => fakePeer(log), audio: createAudioOut(fakeAudio().ctx), attach: () => () => undefined, onRoster: () => undefined });
  await media.start(ROOM);
  media.setMuted(true);
  assert.equal(track.enabled, false);
  media.setMuted(false);
  assert.equal(track.enabled, true);
  media.leave();
  assert.ok(log.includes("stop") && log.includes("close"));
  assert.equal(streams[0]!.closed, true);
  media.leave();
  assert.equal(log.filter((x) => x === "stop").length, 1, "leaving twice does nothing twice");
});

test("a person who refuses the microphone still hears: the mesh starts without one", async () => {
  const { data } = fakeData();
  const media = createHuddleMedia({ later: () => () => undefined, data, me: "me", mic: async () => { throw new Error("denied"); }, newPeer: () => fakePeer([]), audio: createAudioOut(fakeAudio().ctx), attach: () => () => undefined, onRoster: () => undefined, onError: () => undefined });
  await media.start(ROOM);
  assert.deepEqual(Object.keys(media.links()), ["bob"]);
});

test("the room becomes the call: who is in, who holds the floor, whether I am muted", () => {
  const c = callFromHuddle({ ...ROOM, floor: "otto", parties: ROOM.parties.map((p) => (p.who === "me" ? { ...p, muted: true } : p)) }, "me");
  assert.deepEqual(c.cast.map((m) => [m.id, m.name, m.agent]), [["me", "You", false], ["bob", "Bob", false], ["otto", "Otto", true]]);
  assert.equal(c.speaking, "otto");
  assert.equal(c.muted, true);
});

test("joining a full huddle shows the product's own sentence and nothing else changes", async () => {
  const data = sampleData();
  data.act = (async (a: string) => { if (a === "huddle.join") throw new DataError("Huddles hold up to 4 people for now.", "validation.precondition_failed"); return { ok: true }; }) as typeof data.act;
  const m = createModel({ data, onAction: () => undefined, onOpen: () => undefined, changed: () => undefined, later: () => undefined }, { view: "huddle", id: "th1" });
  await m.settle();
  assert.equal(await m.joinLive(), null);
  assert.match(text(m.html()), /Huddles hold up to 4 people for now\./);
});

test("a joined huddle follows the wire: the roster moves the face with the floor, Mute and Leave carry the huddle's id and drive the sound", async () => {
  const data = sampleData();
  const acts: { a: string; input: unknown }[] = [];
  data.act = (async (a: string, input?: unknown) => { acts.push({ a, input }); return a === "huddle.join" ? { huddle: ROOM } : { ok: true }; }) as typeof data.act;
  const real = data.get;
  data.get = (async (q: string, i?: unknown) => (q === "session.me" ? { id: "me" } : real(q, i))) as typeof data.get;
  const sound: string[] = [];
  const m = createModel({ data, onAction: () => undefined, onOpen: () => undefined, changed: () => undefined, later: () => undefined, onMute: (on) => sound.push("mute:" + on), onLeave: () => sound.push("leave") }, { view: "huddle", id: "th1" });
  await m.settle();
  const room = await m.joinLive();
  assert.equal(room?.huddleId, "hud1");
  assert.match(text(m.html()), /You Bob Otto|You.*Bob.*Otto/);
  m.setRoster({ ...ROOM, floor: "otto", parties: ROOM.parties.map((p) => (p.who === "otto" ? { ...p, speaking: true } : p)) });
  assert.match(m.html(), /class="hd-p on" data-k="otto"/);
  await m.press("mute", {});
  await m.settle();
  assert.deepEqual(acts.at(-1), { a: "huddle.mute", input: { id: "hud1", value: true } });
  assert.deepEqual(sound, ["mute:true"]);
  assert.match(m.html(), /Muted/);
  await m.press("leave", {});
  await m.settle();
  assert.equal(sound.at(-1), "leave");
  assert.deepEqual(acts.at(-1), { a: "huddle.leave", input: { id: "hud1", callId: "" } });
});

test("the relay credentials that come with the room are kept for the audio links, and none is invented when there are none", async () => {
  const ice = { servers: [{ urls: ["turn:relay.example:3478"], username: "u", credential: "c" }], ttl: 1800 };
  for (const [given, want] of [[ice, 1], [undefined, 0]] as const) {
    const data = sampleData();
    data.act = (async (a: string) => (a === "huddle.join" ? { huddle: ROOM, ...(given ? { ice: given } : {}) } : { ok: true })) as typeof data.act;
    const m = createModel({ data, onAction: () => undefined, onOpen: () => undefined, changed: () => undefined, later: () => undefined }, { view: "huddle", id: "th1" });
    await m.settle();
    await m.joinLive();
    assert.equal(m.state.ice?.servers.length ?? 0, want);
  }
});

test("at half the credentials' life the huddle asks huddles.ice again and restarts every link with the new servers, on the test clock", async () => {
  const clock = createTestClock();
  const { data, acts } = fakeData();
  const fresh = { servers: [{ urls: ["turn:relay.example:3478"], username: "u2", credential: "c2" }], ttl: 1800 };
  data.act = (async (a: string, input?: unknown) => { acts.push({ a, input }); return a === "huddle.ice" ? { ice: fresh } : { ok: true }; }) as typeof data.act;
  const peers: { configs: unknown[]; restarts: number }[] = [];
  const newPeer = (): PeerLike => {
    const rec = { configs: [] as unknown[], restarts: 0 };
    peers.push(rec);
    return { ...(fakePeer([]) as object), setConfiguration: (c: unknown) => { rec.configs.push(c); }, restartIce: () => { rec.restarts++; } } as unknown as PeerLike;
  };
  const seen: unknown[] = [];
  const media = createHuddleMedia({ data, me: "me", ice: { servers: [], ttl: 1800 }, mic: async () => null, newPeer, later: (ms, fn) => clock.later(ms, fn), audio: createAudioOut(fakeAudio().ctx), attach: () => () => undefined, onRoster: () => undefined, onIce: (i) => seen.push(i) });
  await media.start(ROOM);
  const asked = (): number => acts.filter((a) => a.a === "huddle.ice").length;
  assert.equal(asked(), 0, "nothing is asked before half the life");
  clock.advance(899_000);
  await new Promise((r) => setImmediate(r));
  assert.equal(asked(), 0, "still not at 899 seconds");
  clock.advance(2_000);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(acts.filter((a) => a.a === "huddle.ice").map((a) => a.input), [{ huddleId: "hud1" }]);
  assert.deepEqual(peers[0]!.configs, [{ iceServers: fresh.servers }]);
  assert.equal(peers[0]!.restarts, 1);
  assert.deepEqual(seen, [fresh], "the next link is made with the new servers");
  clock.advance(900_000);
  await new Promise((r) => setImmediate(r));
  assert.equal(asked(), 2, "and again at half of the new life");
  assert.equal(peers[0]!.restarts, 2);
  media.leave();
});
