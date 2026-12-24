// The mesh's negotiation, with a fake peer connection that follows the browser's rules for offers and answers (stable, have-local-offer, have-remote-offer, rollback on a polite collision). The real thing, in
// two real Chromium peers, is test/huddles.mesh.browser.test.ts.
import test from "node:test";
import { realClock } from "../../kernel/src/clock/index.ts";
import assert from "node:assert/strict";
import { HUDDLE_FULL_LINE, HUDDLE_MAX_PEOPLE, createMesh, hasRoom, meshPeers } from "../huddle-mesh.ts";
import type { MeshSignal, PeerLike, StreamLike } from "../huddle-mesh.ts";

class FakePeer implements PeerLike {
  connectionState = "new";
  signalingState = "stable";
  localDescription: unknown = null;
  onnegotiationneeded: (() => void) | null = null;
  onicecandidate: ((e: { candidate: unknown }) => void) | null = null;
  ontrack: ((e: { streams: StreamLike[]; track: { kind?: string } }) => void) | null = null;
  onconnectionstatechange: (() => void) | null = null;
  tracks: unknown[] = [];
  configs: unknown[] = [];
  restarts = 0;
  setConfiguration(c: unknown): void {
    this.configs.push(c);
  }
  restartIce(): void {
    this.restarts++;
  }
  candidates: unknown[] = [];
  closed = false;
  private n = 0;
  private remoteSet = false;
  readonly name: string;
  constructor(name: string) {
    this.name = name;
  }
  addTrack(t: { kind?: string }): void {
    this.tracks.push(t);
    // a browser asks for a negotiation only when it is stable and has not been given the other side's description yet
    queueMicrotask(() => {
      if (this.signalingState === "stable" && !this.remoteSet) this.onnegotiationneeded?.();
    });
  }
  addTransceiver(): void {
    queueMicrotask(() => {
      if (this.signalingState === "stable" && !this.remoteSet) this.onnegotiationneeded?.();
    });
  }
  async setLocalDescription(): Promise<void> {
    if (this.signalingState === "have-remote-offer") {
      this.localDescription = { type: "answer", sdp: `answer-${this.name}-${++this.n}` };
      this.signalingState = "stable";
      this.up();
    } else {
      this.localDescription = { type: "offer", sdp: `offer-${this.name}-${++this.n}` };
      this.signalingState = "have-local-offer";
    }
  }
  async setRemoteDescription(d: unknown): Promise<void> {
    const t = (d as { type: string }).type;
    this.remoteSet = true;
    if (t === "offer") {
      if (this.signalingState === "have-local-offer") this.signalingState = "stable"; // implicit rollback of our own offer
      this.signalingState = "have-remote-offer";
    } else {
      if (this.signalingState !== "have-local-offer") throw new Error(`answer in ${this.signalingState}`);
      this.signalingState = "stable";
      this.up();
    }
  }
  async addIceCandidate(c: unknown): Promise<void> {
    if (this.signalingState === "stable" && this.localDescription === null) throw new Error("no description yet");
    this.candidates.push(c);
  }
  close(): void {
    this.closed = true;
    this.connectionState = "closed";
  }
  private up(): void {
    this.connectionState = "connected";
    this.onconnectionstatechange?.();
    queueMicrotask(() => this.ontrack?.({ streams: [{ getTracks: () => [{ kind: "audio" }] }], track: { kind: "audio" } }));
  }
}

const mic: StreamLike = { getTracks: () => [{ kind: "audio" }] };
const settle = async (): Promise<void> => {
  for (let i = 0; i < 30; i++) await new Promise((r) => setTimeout(r, 0));
};

function room(names: string[], opts: { hold?: (from: string, to: string, s: MeshSignal) => boolean } = {}) {
  const meshes = new Map<string, ReturnType<typeof createMesh>>();
  const peers = new Map<string, FakePeer[]>();
  const heard = new Map<string, string[]>();
  const sent: Array<{ from: string; to: string; kind: string }> = [];
  for (const me of names) {
    heard.set(me, []);
    peers.set(me, []);
    meshes.set(
      me,
      createMesh({
        me,
        stream: mic,
        send: (to, s) => {
          sent.push({ from: me, to, kind: s.kind });
          if (opts.hold?.(me, to, s)) return;
          setTimeout(() => void meshes.get(to)?.signal(me, s), 0);
        },
        newPeer: () => {
          const p = new FakePeer(me);
          peers.get(me)!.push(p);
          return p;
        },
        onRemote: (who) => heard.get(me)!.push(who),
      }),
    );
  }
  const parties = (ids: string[]) => ids.map((who) => ({ who, kind: "person", state: "in" }));
  return { meshes, peers, heard, sent, parties };
}

test("meshPeers: the other people in the huddle and a guest who has joined, never an agent, a guest who has not joined, someone who left, or me", () => {
  const parties = [
    { who: "usr_a", kind: "person", state: "in" },
    { who: "usr_b", kind: "person", state: "in" },
    { who: "usr_c", kind: "person", state: "left" },
    { who: "agt_o", kind: "agent", state: "in" },
    { who: "guest:1", kind: "outside", state: "invited" },
    { who: "guest:2", kind: "outside", state: "in" },
  ];
  assert.deepEqual(meshPeers(parties, "usr_a"), ["usr_b", "guest:2"]);
});

test("hasRoom: 4 people, counting guests who hold a seat, and no more", () => {
  const person = (state: string) => ({ kind: "person", state });
  assert.equal(HUDDLE_MAX_PEOPLE, 4);
  assert.equal(hasRoom([person("in"), person("in"), person("in"), { kind: "agent", state: "in" }]), true);
  assert.equal(hasRoom([person("in"), person("in"), person("in"), person("in")]), false);
  assert.equal(hasRoom([person("in"), person("in"), person("in"), { kind: "outside", state: "invited" }]), false);
  assert.equal(hasRoom([person("in"), person("in"), person("in"), { kind: "outside", state: "in" }]), false);
  assert.equal(hasRoom([person("in"), person("in"), person("in"), person("left")]), true);
  assert.equal(HUDDLE_FULL_LINE, "Huddles hold up to 4 people for now.");
});

test("one person joins another: an offer, an answer, and each hears the other", async () => {
  const r = room(["usr_a", "usr_b"]);
  r.meshes.get("usr_b")!.join(r.parties(["usr_a", "usr_b"]));
  await settle();
  assert.deepEqual(r.sent.filter((s) => s.kind === "offer").map((s) => [s.from, s.to]), [["usr_b", "usr_a"]]);
  assert.equal(r.sent.filter((s) => s.kind === "answer").length, 1);
  assert.deepEqual(r.heard.get("usr_a"), ["usr_b"]);
  assert.deepEqual(r.heard.get("usr_b"), ["usr_a"]);
  assert.deepEqual(r.meshes.get("usr_a")!.state(), { usr_b: "connected" });
});

test("two people who offer at the same moment settle: the polite one yields, one link each", async () => {
  const r = room(["usr_a", "usr_b"]);
  r.meshes.get("usr_a")!.join(r.parties(["usr_a", "usr_b"]));
  r.meshes.get("usr_b")!.join(r.parties(["usr_a", "usr_b"]));
  await settle();
  assert.deepEqual(r.meshes.get("usr_a")!.people(), ["usr_b"]);
  assert.deepEqual(r.meshes.get("usr_b")!.people(), ["usr_a"]);
  assert.deepEqual(r.meshes.get("usr_a")!.state(), { usr_b: "connected" });
  assert.deepEqual(r.meshes.get("usr_b")!.state(), { usr_a: "connected" });
  assert.ok(r.heard.get("usr_a")!.includes("usr_b") && r.heard.get("usr_b")!.includes("usr_a"));
});

test("four people: every pair has one link, six in all, and each hears the three others", async () => {
  const ids = ["usr_a", "usr_b", "usr_c", "usr_d"];
  const r = room(ids);
  // they join one after another, each reaching the ones already there
  for (let i = 0; i < ids.length; i++) {
    r.meshes.get(ids[i]!)!.join(r.parties(ids.slice(0, i + 1)));
    await settle();
  }
  for (const me of ids) {
    assert.deepEqual(r.meshes.get(me)!.people().sort(), ids.filter((x) => x !== me), me);
    assert.deepEqual(Object.values(r.meshes.get(me)!.state()), ["connected", "connected", "connected"], me);
    assert.deepEqual([...new Set(r.heard.get(me))].sort(), ids.filter((x) => x !== me), me);
  }
});

test("a candidate that arrives before its offer waits for it", async () => {
  // hold Ana's first offer back, let her candidate through, then deliver the offer
  const held: Array<() => void> = [];
  const r = room(["usr_a", "usr_b"], {
    hold: (from, to, s) => {
      if (from === "usr_b" && s.kind === "offer") {
        held.push(() => void r.meshes.get(to)!.signal(from, s));
        return true;
      }
      return false;
    },
  });
  r.meshes.get("usr_b")!.join(r.parties(["usr_a", "usr_b"]));
  await settle();
  const pb = r.peers.get("usr_b")![0]!;
  await r.meshes.get("usr_a")!.signal("usr_b", { kind: "ice", data: { candidate: "early" } });
  assert.equal(r.peers.get("usr_a")![0]!.candidates.length, 0, "kept, not applied to a connection with no description");
  held.forEach((f) => f());
  await settle();
  assert.deepEqual(r.peers.get("usr_a")![0]!.candidates, [{ candidate: "early" }]);
  assert.ok(pb.connectionState === "connected");
});

test("leaving: a goodbye closes the other side's link and mine; a signal after close is ignored", async () => {
  const r = room(["usr_a", "usr_b"]);
  r.meshes.get("usr_b")!.join(r.parties(["usr_a", "usr_b"]));
  await settle();
  r.meshes.get("usr_b")!.close();
  await settle();
  assert.deepEqual(r.meshes.get("usr_b")!.people(), []);
  assert.deepEqual(r.meshes.get("usr_a")!.people(), [], "Ana's link to Ben closed on his goodbye");
  assert.ok(r.peers.get("usr_a")![0]!.closed && r.peers.get("usr_b")![0]!.closed);
  await r.meshes.get("usr_b")!.signal("usr_a", { kind: "offer", data: { type: "offer", sdp: "late" } });
  assert.deepEqual(r.meshes.get("usr_b")!.people(), []);
});

test("a person with no microphone still joins and hears", async () => {
  const r = room(["usr_a", "usr_b"]);
  const quiet = createMesh({
    me: "usr_c",
    send: (to, s) => void setTimeout(() => void r.meshes.get(to)?.signal("usr_c", s), 0),
    newPeer: () => new FakePeer("usr_c"),
    onRemote: (who) => r.heard.set("usr_c", [...(r.heard.get("usr_c") ?? []), who]),
  });
  r.meshes.set("usr_c", quiet);
  quiet.join(r.parties(["usr_a", "usr_c"]));
  await settle();
  assert.deepEqual(quiet.state(), { usr_a: "connected" });
});

test("credentials are asked for again at half their life, handed to every connection, and the paths are looked for again; closing stops it", async () => {
  const asked: number[] = [];
  const peers: FakePeer[] = [];
  const mesh = createMesh({
    me: "usr_a",
    stream: mic,
    send: () => undefined,
    newPeer: () => {
      const p = new FakePeer("usr_a");
      peers.push(p);
      return p;
    },
    onRemote: () => undefined,
    iceTtl: 0.02,
    clock: realClock,
    refreshMinMs: 5,
    refreshIce: async () => {
      asked.push(asked.length + 1);
      return { config: { iceServers: [{ urls: ["turn:x"], username: `u${asked.length}`, credential: "c" }] }, ttl: 0.02 };
    },
  });
  mesh.join([{ who: "usr_b", kind: "person", state: "in" }, { who: "usr_c", kind: "person", state: "in" }]);
  await new Promise((r) => setTimeout(r, 120));
  assert.ok(asked.length >= 3, `asked again and again: ${asked.length}`);
  for (const p of peers) {
    assert.ok(p.configs.length >= 3 && p.restarts >= 3, "every connection got each one and restarted its path");
    assert.deepEqual((p.configs.at(-1) as { iceServers: Array<{ username: string }> }).iceServers[0]!.username, `u${p.configs.length}`);
  }
  mesh.close();
  const n = asked.length;
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(asked.length, n, "nothing is asked after the mesh is closed");
});

test("a refresh that fails or has nothing to give is tried again, and never breaks the call", async () => {
  let tries = 0;
  const errors: unknown[] = [];
  const mesh = createMesh({
    me: "usr_a",
    stream: mic,
    send: () => undefined,
    newPeer: () => new FakePeer("usr_a"),
    onRemote: () => undefined,
    onError: (_w, e) => errors.push(e),
    iceTtl: 0.01,
    clock: realClock,
    refreshMinMs: 5,
    refreshIce: async () => {
      tries++;
      if (tries === 1) throw new Error("offline");
      return null;
    },
  });
  mesh.join([{ who: "usr_b", kind: "person", state: "in" }]);
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(tries, 1, "the retry waits a minute, not a loop");
  assert.equal(errors.length, 1);
  assert.deepEqual(mesh.state(), { usr_b: "new" });
  mesh.close();
});
