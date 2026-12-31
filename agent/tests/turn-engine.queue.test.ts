import test from "node:test";
import assert from "node:assert/strict";
import { route } from "../../lib/route.ts";
import type { RouteMessage, RouteMention } from "../../lib/route.ts";
import {
  createTurnEngine,
  createMemoryLeases,
  createMemoryMessages,
  createMemoryQueue,
  scriptedProvider,
  assignDefaults,
  withMode,
  defaultMode,
} from "../src/turn-engine/index.ts";
import type { DriverEvent, EngineAgent, OpenThread } from "../src/turn-engine/index.ts";
import { gate, manualClock, until } from "../src/turn-engine/harness.ts";

const person = (id: string) => ({ kind: "person" as const, id });
const agent = (id: string) => ({ kind: "agent" as const, id });
const ok: DriverEvent[] = [
  { type: "text", text: "ok" },
  { type: "usage", inputTokens: 10, outputTokens: 2 },
  { type: "done" },
];
const quiet: DriverEvent[] = [{ type: "usage", inputTokens: 10, outputTokens: 2 }, { type: "done" }];
const agents = (): EngineAgent[] => [
  { id: "intake", mode: "lead" },
  { id: "docs", mode: "listen" },
  { id: "billing", mode: "listen" },
];
const thread = (id: string, over: Partial<OpenThread> = {}): OpenThread => ({
  id,
  kind: "chat",
  starter: "dana",
  agents: agents(),
  ...over,
});

test("route decisions in the engine match lib route() for the whole table", async () => {
  const p = scriptedProvider({ script: quiet });
  const engine = createTurnEngine({ holder: "host:s", openSession: p.openSession });
  engine.openThread(thread("T"));
  const table: RouteMessage[] = [
    { author: person("dana"), mentions: [] },
    // before any call by name: an agent that was called answers alone (turn-engine.listen.test.ts)
    { author: agent("docs"), mentions: [], depth: 0 },
    { author: person("dana"), mentions: [agent("docs")] },
    { author: person("dana"), mentions: [agent("billing"), agent("docs"), agent("billing")] },
    { author: person("dana"), mentions: [person("sam")] },
    { author: person("dana"), mentions: [person("sam"), agent("docs")] },
    { author: agent("docs"), mentions: [agent("billing")], depth: 3 },
    { author: agent("docs"), mentions: [agent("billing")], depth: 8 },
    { author: agent("intake"), mentions: [agent("intake")], depth: 0 },
  ];
  for (const m of table) {
    const want = route({ agents: agents() }, m);
    const got = engine.receive({
      threadId: "T",
      author: m.author,
      mentions: m.mentions,
      ...(m.depth === undefined ? {} : { depth: m.depth }),
    });
    assert.deepEqual(got.responders, want.responders);
    assert.equal(got.reason, want.reason);
    assert.equal(got.qseqs.length, want.responders.length);
  }
  await engine.idle("T");
});

test("one turn at a time per AGENT per thread, in queue order (ARCH 6.2: the same agent never overlaps itself)", async () => {
  let live = 0,
    peak = 0;
  const order: number[] = [];
  const p = scriptedProvider({
    script: quiet,
    beforeEvent: async (i, _ev, spec) => {
      if (i === 0) {
        live++;
        peak = Math.max(peak, live);
        order.push(spec.agent.id === "intake" ? 1 : 0);
        await new Promise<void>((r) => setImmediate(r));
        live--;
      }
    },
  });
  const engine = createTurnEngine({ holder: "host:s", openSession: p.openSession });
  engine.openThread(thread("T"));
  // three people, so three turns: what one person sends while the agent is busy is read in one (turn-engine.one-wake.test.ts)
  engine.receive({ threadId: "T", author: person("dana"), body: "one" });
  engine.receive({ threadId: "T", author: person("sam"), body: "two" });
  engine.receive({ threadId: "T", author: person("dana"), body: "three" });
  await engine.idle("T");
  assert.equal(peak, 1, "three messages to the same agent never run together");
  assert.deepEqual(order, [1, 1, 1]);
  assert.deepEqual(
    engine.turns("T").map((t) => t.state),
    ["completed", "completed", "completed"],
  );
  assert.deepEqual(
    engine.turns("T").map((t) => t.qseq),
    [1, 2, 3],
  );
});

test("different agents asked in different messages run together, each in its own turn (ARCH 6.2 as changed 14 Nov 2026)", async () => {
  let live = 0,
    peak = 0;
  const hold = gate();
  const p = scriptedProvider({
    script: quiet,
    beforeEvent: async (i) => {
      if (i === 0) {
        live++;
        peak = Math.max(peak, live);
        await hold.wait;
        live--;
      }
    },
  });
  const engine = createTurnEngine({ holder: "host:s", openSession: p.openSession });
  engine.openThread(thread("T"));
  engine.receive({ threadId: "T", author: person("dana"), body: "one" });
  engine.receive({ threadId: "T", author: person("dana"), mentions: [agent("docs")], body: "two" });
  engine.receive({ threadId: "T", author: person("dana"), mentions: [agent("billing")], body: "three" });
  await until(() => p.sessions.length === 3);
  assert.equal(peak, 3, "three agents, three turns at once");
  hold.open();
  await engine.idle("T");
  assert.deepEqual(
    engine.turns("T").map((t) => [t.agentId, t.state]),
    [
      ["intake", "completed"],
      ["docs", "completed"],
      ["billing", "completed"],
    ],
  );
});

test("different threads run at the same time", async () => {
  const hold = gate();
  const p = scriptedProvider({
    script: ok,
    beforeEvent: async (i) => {
      if (i === 0) await hold.wait;
    },
  });
  const engine = createTurnEngine({ holder: "host:s", openSession: p.openSession });
  engine.openThread(thread("A"));
  engine.openThread(thread("B"));
  engine.receive({ threadId: "A", author: person("dana") });
  engine.receive({ threadId: "B", author: person("dana") });
  await until(() => p.sessions.length === 2);
  hold.open();
  await Promise.all([engine.idle("A"), engine.idle("B")]);
  assert.equal(engine.turns().length, 2);
});

test("steering: a message during a turn is injected at the next step boundary, not run as a second turn", async () => {
  const hold = gate();
  const seen: string[] = [];
  const p = scriptedProvider({
    script: [
      { type: "tool_call", id: "c1", name: "files.read", input: {} },
      { type: "text", text: "done" },
      { type: "done" },
    ],
    beforeEvent: async (i) => {
      if (i === 0) await hold.wait;
    },
  });
  const engine = createTurnEngine({
    holder: "host:s",
    openSession: p.openSession,
    callTool: async (c) => {
      seen.push(c.name);
      return { ok: true, content: "x" };
    },
  });
  engine.openThread(thread("T"));
  engine.receive({ threadId: "T", author: person("dana"), body: "start" });
  await until(() => p.sessions.length === 1);
  const second = engine.receive({ threadId: "T", author: person("dana"), body: "also this" });
  assert.equal(engine.queue("T").find((r) => r.qseq === second.qseqs[0])?.steer, true);
  hold.open();
  await engine.idle("T");
  assert.equal(p.sends(), 1, "steering is not a second provider call");
  assert.deepEqual(
    p.sessions[0]?.injected.map((m) => m.body),
    ["also this"],
  );
  assert.deepEqual(seen, ["files.read"]);
  assert.equal(engine.turns("T").length, 1);
  assert.equal(engine.turns("T")[0]?.injected, 1);
  assert.equal(engine.queue("T").find((r) => r.qseq === second.qseqs[0])?.state, "consumed");
  assert.ok(engine.events("T").some((e) => e.type === "queue.consumed"));
});

test("a waiting message that no step boundary reached runs as its own turn afterwards", async () => {
  const hold = gate();
  const p = scriptedProvider({
    script: ok,
    beforeEvent: async (i) => {
      if (i === 0) await hold.wait;
    },
  });
  const engine = createTurnEngine({ holder: "host:s", openSession: p.openSession });
  engine.openThread(thread("T"));
  engine.receive({ threadId: "T", author: person("dana"), body: "first" });
  await until(() => p.sessions.length === 1);
  engine.receive({ threadId: "T", author: person("dana"), body: "second" });
  hold.open();
  await engine.idle("T");
  assert.equal(engine.turns("T").length, 2);
  assert.equal(p.sessions[0]?.injected.length, 0);
  assert.equal(p.sessions[1]?.inputs[0]?.trigger?.body, "second");
});

test("interrupt cancels the running turn now and runs first, ahead of earlier queued items", async () => {
  const hold = gate();
  const started: string[] = [];
  const p = scriptedProvider({
    script: quiet,
    beforeEvent: async (i, _e, spec) => {
      if (i === 0) {
        started.push(spec.agent.id);
        if (started.length === 1) await hold.wait;
      }
    },
  });
  const engine = createTurnEngine({ holder: "host:s", openSession: p.openSession });
  engine.openThread(thread("T"));
  engine.receive({ threadId: "T", author: person("dana"), body: "long job" });
  await until(() => p.sessions.length === 1);
  engine.receive({ threadId: "T", author: person("dana"), mentions: [agent("billing")], body: "queued behind" });
  engine.receive(
    { threadId: "T", author: person("dana"), mentions: [agent("docs")], body: "stop and send" },
    { interrupt: true },
  );
  await engine.idle("T");
  const turns = engine.turns("T");
  assert.deepEqual(
    turns.map((t) => [t.agentId, t.state]),
    [
      ["intake", "cancelled"],
      ["docs", "completed"],
      ["billing", "completed"],
    ],
  );
  assert.equal(turns[1]?.kind, "interrupt");
  assert.equal(p.sessions[0]?.cancelled, true);
  assert.ok(engine.events("T").some((e) => e.type === "turn.cancelled"));
});

test("stop cancels the running turn; clearQueue also drops what waits", async () => {
  const hold = gate();
  const p = scriptedProvider({
    script: ok,
    beforeEvent: async (i) => {
      if (i === 0) await hold.wait;
    },
  });
  const engine = createTurnEngine({ holder: "host:s", openSession: p.openSession });
  engine.openThread(thread("T"));
  engine.receive({ threadId: "T", author: person("dana"), body: "a" });
  await until(() => p.sessions.length === 1);
  engine.receive({ threadId: "T", author: person("dana"), mentions: [agent("docs")], body: "b" });
  await engine.stop("T", { clearQueue: true });
  await engine.idle("T");
  assert.deepEqual(
    engine.turns("T").map((t) => t.state),
    ["cancelled"],
  );
  assert.equal(engine.queue("T").filter((r) => r.state === "cancelled").length, 2);
  // the thread is not stuck: the next message runs fresh
  hold.open();
  engine.receive({ threadId: "T", author: person("dana"), body: "again" });
  await engine.idle("T");
  assert.equal(engine.turns("T").at(-1)?.state, "completed");
});

test("hop limit: two agents mentioning each other stop after the same pair has passed it twice (owner ruling, 4 Nov; at most 3 hand-offs in all) and wait for a person", async () => {
  const p = scriptedProvider({
    script: (_in, spec) => [
      { type: "text", text: "your turn" },
      { type: "done", mentions: [agent(spec.agent.id === "a" ? "b" : "a")] as RouteMention[] },
    ],
  });
  const engine = createTurnEngine({ holder: "host:s", openSession: p.openSession });
  engine.openThread({
    id: "C",
    kind: "channel",
    starter: "dana",
    agents: [
      { id: "a", mode: "listen" },
      { id: "b", mode: "listen" },
    ],
  });
  engine.receive({ threadId: "C", author: person("dana"), mentions: [agent("a")] });
  await engine.idle("C");
  assert.deepEqual(
    engine.turns("C").map((t) => t.agentId),
    ["a", "b", "a"],
  );
  assert.equal(engine.events("C").filter((e) => e.type === "turn.waiting").length, 1);
  // a person reply resets the count
  engine.receive({ threadId: "C", author: person("dana"), mentions: [agent("b")] });
  await engine.idle("C");
  assert.equal(engine.turns("C").length, 6);
});

test("hop limit is configurable through policy", async () => {
  const p = scriptedProvider({
    script: (_in, spec) => [{ type: "done", mentions: [agent(spec.agent.id === "a" ? "b" : "a")] as RouteMention[] }],
  });
  const engine = createTurnEngine({ holder: "host:s", openSession: p.openSession, policy: { agentHops: 1 } });
  engine.openThread({
    id: "C",
    kind: "channel",
    starter: "dana",
    agents: [
      { id: "a", mode: "listen" },
      { id: "b", mode: "listen" },
    ],
  });
  engine.receive({ threadId: "C", author: person("dana"), mentions: [agent("a")] });
  await engine.idle("C");
  assert.deepEqual(
    engine.turns("C").map((t) => t.agentId),
    ["a", "b"],
  );
});

test("a failed turn writes turn.failed, frees the lease, and the next message runs fresh", async () => {
  let n = 0;
  const leases = createMemoryLeases();
  const clock = manualClock();
  const p = scriptedProvider({
    script: () => (++n === 1 ? [{ type: "error", code: "provider_down", message: "503" }] : ok),
  });
  const engine = createTurnEngine({ holder: "host:s", openSession: p.openSession, leases, now: clock.now });
  engine.openThread(thread("T"));
  engine.receive({ threadId: "T", author: person("dana") });
  await engine.idle("T");
  assert.equal(engine.turns("T")[0]?.state, "failed");
  assert.equal(engine.turns("T")[0]?.error?.code, "provider_down");
  assert.equal(leases.get("T", clock.now()), null, "lease released");
  engine.receive({ threadId: "T", author: person("dana") });
  await engine.idle("T");
  assert.equal(engine.turns("T")[1]?.state, "completed");
});

test("a driver that throws is a failed turn, not a stuck thread", async () => {
  const engine = createTurnEngine({
    holder: "host:s",
    openSession: async () => {
      throw new Error("no sandbox");
    },
  });
  engine.openThread(thread("T"));
  engine.receive({ threadId: "T", author: person("dana") });
  await engine.idle("T");
  assert.equal(engine.turns("T")[0]?.state, "failed");
  assert.ok(engine.events("T").some((e) => e.type === "turn.failed"));
});

test("steering: only the person whose turn it is steers; anyone else, or another agent, waits for a turn of their own on their own access", async () => {
  const hold = gate();
  const p = scriptedProvider({
    script: [
      { type: "tool_call", id: "c1", name: "files.read", input: {} },
      { type: "text", text: "done" },
      { type: "done" },
    ],
    beforeEvent: async (i) => {
      if (i === 0) await hold.wait;
    },
  });
  const engine = createTurnEngine({
    holder: "host:s",
    openSession: p.openSession,
    callTool: async () => ({ ok: true, content: "x" }),
  });
  engine.openThread(thread("T", { starter: "dana" }));
  engine.receive({ threadId: "T", author: person("dana"), body: "start" });
  await until(() => p.sessions.length === 1);
  const sam = engine.receive({ threadId: "T", author: person("sam"), body: "from sam" });
  const mine = engine.receive({ threadId: "T", author: person("dana"), body: "from dana" });
  const steerOf = (q: number | undefined): boolean | undefined => engine.queue("T").find((r) => r.qseq === q)?.steer;
  assert.deepEqual([steerOf(sam.qseqs[0]), steerOf(mine.qseqs[0])], [false, true]);
  hold.open();
  await engine.idle("T");
  assert.deepEqual(
    p.sessions[0]?.injected.map((m) => m.body),
    ["from dana"],
    "the running session read only its owner's words",
  );
  assert.deepEqual(
    engine.turns("T").map((t) => [t.asker, t.payerReason]),
    [
      ["dana", "starter"],
      ["sam", "steerer"],
    ],
  );
  assert.equal(p.sessions.length, 2, "the other person's turn opened a session of its own");
});

test("account: a Job's line wakes the lead that wrote it, stays the agent's words, and the person who started the Job pays", async () => {
  const p = scriptedProvider({ script: ok });
  const engine = createTurnEngine({ holder: "host:s", openSession: p.openSession });
  engine.openThread(thread("T", { starter: "dana" }));
  assert.deepEqual(
    engine.receive({ threadId: "T", author: agent("intake"), body: "plain", depth: 0 }).responders,
    [],
    "an agent's own line wakes nothing",
  );
  assert.deepEqual(
    engine.receive({ threadId: "T", author: agent("intake"), body: "Helper found", depth: 0, job: "sam" }).responders,
    ["intake"],
  );
  await engine.idle("T");
  assert.deepEqual(
    engine.turns("T").map((t) => [t.asker, t.payerReason, t.kind]),
    [["sam", "steerer", "message"]],
  );
  assert.deepEqual(
    engine.spend().map((s) => s.payer),
    ["sam"],
  );
  engine.receive({ threadId: "T", author: agent("intake"), body: "Helper found again", depth: 0, job: "dana" });
  await engine.idle("T");
  assert.deepEqual(
    engine.turns("T").map((t) => [t.asker, t.payerReason]),
    [
      ["sam", "steerer"],
      ["dana", "starter"],
    ],
  );
});

test("account: the starter pays by default, whoever steers pays for the turn their message causes, a wake runs on the starter", async () => {
  const p = scriptedProvider({ script: ok });
  const engine = createTurnEngine({ holder: "host:s", openSession: p.openSession });
  engine.openThread(thread("T", { starter: "dana" }));
  engine.receive({ threadId: "T", author: person("dana") });
  engine.receive({ threadId: "T", author: person("sam") });
  engine.wake("T", "intake", { about: "test", from: "dana" });
  await engine.idle("T");
  assert.deepEqual(
    engine.turns("T").map((t) => [t.asker, t.payerReason]),
    [
      ["dana", "starter"],
      ["sam", "steerer"],
      ["dana", "starter"],
    ],
  );
  assert.deepEqual(
    engine.spend().map((s) => s.payer),
    ["dana", "sam", "dana"],
  );
  assert.equal(engine.turns("T")[2]?.kind, "wake");
});

test("lease: compare-and-set, expiry after 20 s, renew only by the holder", () => {
  const clock = manualClock();
  const l = createMemoryLeases();
  assert.ok(l.acquire("T", "host:a", clock.now()));
  assert.equal(l.acquire("T", "device:d", clock.now()), null);
  assert.ok(l.acquire("T", "host:a", clock.now()), "re-acquire by the holder is a renew");
  clock.advance(19_000);
  assert.equal(l.renew("T", "host:a", clock.now()), true);
  assert.equal(l.renew("T", "device:d", clock.now()), false);
  clock.advance(19_999);
  assert.equal(l.acquire("T", "device:d", clock.now()), null);
  clock.advance(2);
  assert.ok(l.acquire("T", "device:d", clock.now()), "free after expiry");
  assert.equal(l.renew("T", "host:a", clock.now()), false, "the old holder learns it lost");
  assert.equal(l.release("T", "host:a"), false);
  assert.equal(l.release("T", "device:d"), true);
});

test("heartbeat: a holder that lost its lease stops its turn and leaves the queue row to the new holder", async () => {
  const clock = manualClock();
  const leases = createMemoryLeases();
  const beats: Array<() => void> = [];
  const hold = gate();
  const p = scriptedProvider({
    script: ok,
    beforeEvent: async (i) => {
      if (i === 0) await hold.wait;
    },
  });
  const engine = createTurnEngine({
    holder: "host:a",
    openSession: p.openSession,
    leases,
    now: clock.now,
    schedule: (fn) => {
      beats.push(fn);
      return () => {};
    },
  });
  engine.openThread(thread("T"));
  engine.receive({ threadId: "T", author: person("dana") });
  await until(() => p.sessions.length === 1 && beats.length === 1);
  beats[0]?.(); // healthy beat
  assert.equal(engine.turns("T")[0]?.state, "running");
  clock.advance(21_000);
  assert.ok(leases.acquire("T", "host:b", clock.now()), "another host takes the expired lease");
  beats[0]?.();
  await engine.idle("T");
  assert.equal(engine.turns("T")[0]?.state, "failed");
  assert.equal(engine.turns("T")[0]?.error?.code, "lease_lost");
  assert.equal(engine.queue("T")[0]?.state, "running", "the new holder owns the row");
  assert.ok(!engine.events("T").some((e) => e.type === "turn.completed" || e.type === "turn.failed"));
});

test("crash: a turn that had called no tool runs again on the next host, and nobody hears about it", async () => {
  const clock = manualClock();
  const queue = createMemoryQueue();
  const leases = createMemoryLeases();
  const hold = gate();
  const pa = scriptedProvider({
    script: ok,
    beforeEvent: async (i) => {
      if (i === 0) await hold.wait;
    },
  });
  const a = createTurnEngine({ holder: "host:a", openSession: pa.openSession, queue, leases, now: clock.now });
  const pb = scriptedProvider({ script: ok });
  const b = createTurnEngine({ holder: "host:b", openSession: pb.openSession, queue, leases, now: clock.now });
  a.openThread(thread("T"));
  b.openThread(thread("T"));
  a.receive({ threadId: "T", author: person("dana") });
  await until(() => pa.sessions.length === 1);
  assert.equal(b.recover("T"), false, "the holder is still beating");
  clock.advance(21_000);
  assert.equal(b.recover("T"), true);
  await b.idle("T");
  assert.equal(b.turns("T")[0]?.state, "completed");
  assert.ok(!b.events("T").some((e) => e.type === "turn.failed"), "it ran again, so there is nothing to say");
  hold.open();
  await a.stop("T");
  await a.idle("T");
  assert.equal(queue.list("T").filter((r) => r.state === "done").length, 1);
});

test("crash: a turn that had started a tool is never replayed: it ends as lost and a person decides", async () => {
  const clock = manualClock();
  const queue = createMemoryQueue();
  const leases = createMemoryLeases();
  const hold = gate();
  const script: DriverEvent[] = [{ type: "tool_call", id: "c1", name: "send_email", input: {} }, { type: "done" }];
  const pa = scriptedProvider({ script });
  const a = createTurnEngine({
    holder: "host:a",
    openSession: pa.openSession,
    queue,
    leases,
    now: clock.now,
    callTool: async () => {
      await hold.wait;
      return { ok: true, content: {} };
    },
  });
  const pb = scriptedProvider({ script: ok });
  const b = createTurnEngine({
    holder: "host:b",
    openSession: pb.openSession,
    queue,
    leases,
    now: clock.now,
    lostTurn: (row) => `trn_row${row.qseq}`,
  });
  a.openThread(thread("T"));
  b.openThread(thread("T"));
  a.receive({ threadId: "T", author: person("dana") });
  await until(() => queue.list("T")[0]?.touched === true);
  clock.advance(21_000);
  assert.equal(b.recover("T"), true);
  await b.idle("T");
  assert.equal(pb.sessions.length, 0, "the send is not run a second time");
  const lost = b.events("T").find((e) => e.type === "turn.failed");
  assert.deepEqual(lost && lost.type === "turn.failed" ? [lost.code, lost.turnId, lost.asker] : [], [
    "host_lost",
    "trn_row1",
    "dana",
  ]);
  assert.equal(queue.list("T")[0]?.state, "done");
  hold.open();
  await a.stop("T");
  await a.idle("T");
});

// A host's holder names its boot ("host:s:<boot>"), and `family` ("host:s") is what its boots share. A lease of an earlier boot is taken over only after it has gone a full heartbeat without being renewed.
const boot = (n: number): { holder: string; family: string } => ({ holder: `host:s:${n}`, family: "host:s" });
const HOLD_BEATS = (beats: Array<() => void>) => (fn: () => void) => {
  beats.push(fn);
  return () => {};
};

test("restart: an earlier boot's lease that is still being renewed is never taken, and that boot finishes alone", async () => {
  const clock = manualClock();
  const queue = createMemoryQueue();
  const leases = createMemoryLeases();
  const hold = gate();
  const beats: Array<() => void> = [];
  const sent: string[] = [];
  const script: DriverEvent[] = [{ type: "tool_call", id: "c1", name: "send_email", input: {} }, { type: "done" }];
  const pa = scriptedProvider({ script });
  const a = createTurnEngine({
    ...boot(1),
    openSession: pa.openSession,
    queue,
    leases,
    now: clock.now,
    schedule: HOLD_BEATS(beats),
    callTool: async () => {
      await hold.wait;
      sent.push("send_email");
      return { ok: true, content: {} };
    },
  });
  const pb = scriptedProvider({ script: ok });
  const b = createTurnEngine({ ...boot(2), openSession: pb.openSession, queue, leases, now: clock.now });
  a.openThread(thread("T"));
  b.openThread(thread("T"));
  a.receive({ threadId: "T", author: person("dana") });
  await until(() => queue.list("T")[0]?.touched === true && beats.length === 1);
  assert.equal(b.recover("T"), false, "first look: only noted");
  // the old process is slow but alive: it renews every heartbeat, so the lease keeps moving
  for (let i = 0; i < 4; i++) {
    clock.advance(4_000);
    beats[0]?.();
    assert.equal(b.recover("T"), false, `still being renewed at ${(i + 1) * 4} s`);
  }
  assert.equal(queue.list("T")[0]?.state, "running", "its row is untouched");
  hold.open();
  await a.idle("T");
  assert.deepEqual(sent, ["send_email"], "the old process sent once, alone");
  assert.equal(queue.list("T").filter((r) => r.state === "done").length, 1);
  assert.equal(pb.sessions.length, 0, "the new boot ran nothing for that message");
});

test("restart: an earlier boot that has gone a full heartbeat without a renewal is taken over after two missed heartbeats (about 11 s), and it finds out", async () => {
  const clock = manualClock();
  const queue = createMemoryQueue();
  const leases = createMemoryLeases();
  const hold = gate();
  const beats: Array<() => void> = [];
  const script: DriverEvent[] = [{ type: "tool_call", id: "c1", name: "send_email", input: {} }, { type: "done" }];
  const a = createTurnEngine({
    ...boot(1),
    openSession: scriptedProvider({ script }).openSession,
    queue,
    leases,
    now: clock.now,
    schedule: HOLD_BEATS(beats),
    callTool: async () => {
      await hold.wait;
      return { ok: true, content: {} };
    },
  });
  const b = createTurnEngine({
    ...boot(2),
    openSession: scriptedProvider({ script: ok }).openSession,
    queue,
    leases,
    now: clock.now,
    lostTurn: (row) => `trn_row${row.qseq}`,
  });
  a.openThread(thread("T"));
  b.openThread(thread("T"));
  a.receive({ threadId: "T", author: person("dana") });
  await until(() => queue.list("T")[0]?.touched === true && beats.length === 1);
  // the old process stops beating (it is dead, or frozen)
  assert.equal(b.recover("T"), false, "first look: only noted");
  clock.advance(5_000);
  assert.equal(b.recover("T"), false, "one missed heartbeat is not enough");
  clock.advance(5_000);
  assert.equal(b.recover("T"), false, "two heartbeats, no margin yet");
  clock.advance(1_500);
  assert.equal(b.recover("T"), true, "11.5 s with no renewal: taken over");
  await b.idle("T");
  const lost = b.events("T").find((e) => e.type === "turn.failed");
  assert.deepEqual(lost && lost.type === "turn.failed" ? [lost.code, lost.turnId] : [], ["host_lost", "trn_row1"]);
  assert.equal(queue.list("T")[0]?.state, "done");
  // the old boot wakes up: its renewal is refused, so its turn ends lease_lost instead of going on beside the new one
  beats[0]?.();
  hold.open();
  await a.idle("T");
  assert.equal(a.turns("T")[0]?.error?.code, "lease_lost");
  assert.equal(
    a.events("T").some((e) => e.type === "turn.completed"),
    false,
    "it never completes the turn",
  );
});

test("restart: an earlier boot that was 7 s late for one beat but renews is not taken", async () => {
  const clock = manualClock();
  const queue = createMemoryQueue();
  const leases = createMemoryLeases();
  const hold = gate();
  const beats: Array<() => void> = [];
  const script: DriverEvent[] = [{ type: "tool_call", id: "c1", name: "send_email", input: {} }, { type: "done" }];
  const a = createTurnEngine({
    ...boot(1),
    openSession: scriptedProvider({ script }).openSession,
    queue,
    leases,
    now: clock.now,
    schedule: HOLD_BEATS(beats),
    callTool: async () => {
      await hold.wait;
      return { ok: true, content: {} };
    },
  });
  const b = createTurnEngine({
    ...boot(2),
    openSession: scriptedProvider({ script: ok }).openSession,
    queue,
    leases,
    now: clock.now,
  });
  a.openThread(thread("T"));
  b.openThread(thread("T"));
  a.receive({ threadId: "T", author: person("dana") });
  await until(() => queue.list("T")[0]?.touched === true && beats.length === 1);
  assert.equal(b.recover("T"), false, "first look");
  clock.advance(7_000); // the old process's loop was blocked: it missed its beat by 2 s
  assert.equal(b.recover("T"), false, "7 s unmoved is under two heartbeats");
  beats[0]?.(); // it wakes up and renews
  clock.advance(6_000);
  assert.equal(b.recover("T"), false, "the renewal moved the lease: the count starts again");
  clock.advance(7_000);
  beats[0]?.();
  assert.equal(b.recover("T"), false, "and again");
  assert.equal(queue.list("T")[0]?.state, "running", "the old turn is untouched throughout");
  hold.open();
  await a.idle("T");
  assert.equal(queue.list("T").filter((r) => r.state === "done").length, 1);
});

test("recovery stays off for another host's lease, for a different family, and for a thread this engine runs", async () => {
  const clock = manualClock();
  const queue = createMemoryQueue();
  const leases = createMemoryLeases();
  const hold = gate();
  const pa = scriptedProvider({
    script: ok,
    beforeEvent: async (i) => {
      if (i === 0) await hold.wait;
    },
  });
  const a = createTurnEngine({ ...boot(1), openSession: pa.openSession, queue, leases, now: clock.now });
  a.openThread(thread("T"));
  a.receive({ threadId: "T", author: person("dana") });
  await until(() => pa.sessions.length === 1);
  assert.equal(a.recover("T"), false, "the engine that runs the turn never takes its own thread from itself");
  const other = createTurnEngine({
    holder: "host:other:1",
    family: "host:other",
    openSession: scriptedProvider({ script: ok }).openSession,
    queue,
    leases,
    now: clock.now,
  });
  other.openThread(thread("T"));
  for (let i = 0; i < 3; i++) {
    clock.advance(6_000);
    assert.equal(other.recover("T"), false, "another host's lease holds it for as long as it is live (18 s of its 20)");
  }
  hold.open();
  await a.idle("T");
});

test("an engine that runs its own tools crosses the same line: a tool block marks the row", async () => {
  const queue = createMemoryQueue();
  const p = scriptedProvider({
    script: [
      { type: "block", kind: "tool_call", payload: { id: "c1", name: "Bash" } },
      { type: "text", text: "ok" },
      { type: "done" },
    ],
  });
  const engine = createTurnEngine({ holder: "host:s", openSession: p.openSession, queue });
  engine.openThread(thread("T"));
  engine.receive({ threadId: "T", author: person("dana") });
  await engine.idle("T");
  assert.equal(queue.list("T")[0]?.touched, true);
});

test("a wake that was running when the host died is not replayed either: its answer was already used up", async () => {
  const clock = manualClock();
  const queue = createMemoryQueue();
  const leases = createMemoryLeases();
  const hold = gate();
  const pa = scriptedProvider({
    script: ok,
    beforeEvent: async (i) => {
      if (i === 0) await hold.wait;
    },
  });
  const a = createTurnEngine({ holder: "host:a", openSession: pa.openSession, queue, leases, now: clock.now });
  const pb = scriptedProvider({ script: ok });
  const b = createTurnEngine({ holder: "host:b", openSession: pb.openSession, queue, leases, now: clock.now });
  a.openThread(thread("T"));
  b.openThread(thread("T"));
  a.wake("T", "intake", { about: "test", from: "dana" });
  await until(() => pa.sessions.length === 1);
  clock.advance(21_000);
  b.recover("T");
  await b.idle("T");
  assert.equal(pb.sessions.length, 0);
  assert.ok(b.events("T").some((e) => e.type === "turn.failed" && e.code === "host_lost"));
  hold.open();
  await a.stop("T");
  await a.idle("T");
});

test("an agent that is paused or gone takes no turn: nothing is opened and nothing is paid for", async () => {
  const p = scriptedProvider({ script: ok });
  let resolved = 0;
  const engine = createTurnEngine({
    holder: "host:s",
    openSession: p.openSession,
    admit: async () => ({ code: "agent_paused", message: "Paused for the audit" }),
    resolveAccount: async () => {
      resolved += 1;
      return null;
    },
  });
  engine.openThread(thread("T"));
  engine.receive({ threadId: "T", author: person("dana") });
  await engine.idle("T");
  assert.equal(p.sessions.length, 0);
  assert.equal(resolved, 0);
  assert.ok(engine.events("T").some((e) => e.type === "turn.failed" && e.code === "agent_paused"));
});

test("a check that cannot answer lets the turn through", async () => {
  const p = scriptedProvider({ script: ok });
  const engine = createTurnEngine({
    holder: "host:s",
    openSession: p.openSession,
    admit: async () => {
      throw new Error("down");
    },
  });
  engine.openThread(thread("T"));
  engine.receive({ threadId: "T", author: person("dana") });
  await engine.idle("T");
  assert.equal(engine.turns("T")[0]?.state, "completed");
});

test("heartbeat: a lease store that is gone ends the beat quietly instead of throwing out of the timer", async () => {
  const clock = manualClock();
  const real = createMemoryLeases();
  let closed = false;
  const leases = {
    ...real,
    renew: (...a: Parameters<typeof real.renew>) => {
      if (closed) throw new Error("database is not open");
      return real.renew(...a);
    },
  };
  const beats: Array<() => void> = [];
  const stopped: number[] = [];
  const hold = gate();
  const p = scriptedProvider({
    script: ok,
    beforeEvent: async (i) => {
      if (i === 0) await hold.wait;
    },
  });
  const engine = createTurnEngine({
    holder: "host:a",
    openSession: p.openSession,
    leases,
    now: clock.now,
    schedule: (fn) => {
      beats.push(fn);
      return () => {
        stopped.push(1);
      };
    },
  });
  engine.openThread(thread("T"));
  engine.receive({ threadId: "T", author: person("dana") });
  await until(() => p.sessions.length === 1 && beats.length === 1);
  closed = true;
  assert.doesNotThrow(() => beats[0]?.(), "the host shut down under a running turn");
  assert.equal(stopped.length, 1, "the beat stopped");
  closed = false;
  hold.open();
  await engine.stop("T");
});

test("crash after the reply: the answer and the end of its row are saved in one step, so the turn is not run again", async () => {
  const clock = manualClock();
  const queue = createMemoryQueue();
  const leases = createMemoryLeases();
  const messages = createMemoryMessages();
  const pa = scriptedProvider({ script: ok });
  let steps = 0;
  const states: string[][] = [];
  const a = createTurnEngine({
    holder: "host:a",
    openSession: pa.openSession,
    queue,
    leases,
    messages,
    now: clock.now,
    atomic: (fn) => {
      const had = messages.recent("T", 10).length;
      const out = fn();
      const saved = messages.recent("T", 10);
      if (saved.length > had && saved.at(-1)?.author.kind === "agent") {
        steps++;
        states.push(queue.list("T").map((r) => r.state));
      }
      return out;
    },
  });
  const pb = scriptedProvider({ script: ok });
  const b = createTurnEngine({
    holder: "host:b",
    openSession: pb.openSession,
    queue,
    leases,
    messages,
    now: clock.now,
  });
  a.openThread(thread("T"));
  a.receive({ threadId: "T", author: person("dana") });
  await a.idle("T");
  assert.deepEqual([steps, states], [1, [["done"]]], "the step that saved the answer also closed the row");
  b.openThread(thread("T"));
  clock.advance(21_000);
  b.recover("T");
  await b.idle("T");
  assert.equal(pb.sessions.length, 0, "no second session is opened for the same message");
  assert.deepEqual(
    queue.list("T").map((r) => r.state),
    ["done"],
  );
});

test("placement: an item that belongs on a device is handed off, and the device engine runs it", async () => {
  const queue = createMemoryQueue();
  const leases = createMemoryLeases();
  const host = createTurnEngine({
    holder: "host:s",
    openSession: scriptedProvider({ script: ok }).openSession,
    queue,
    leases,
    place: () => "device",
  });
  const pd = scriptedProvider({ script: ok });
  const device = createTurnEngine({ holder: "device:laptop", openSession: pd.openSession, queue, leases });
  host.openThread(thread("T"));
  device.openThread(thread("T"));
  host.receive({ threadId: "T", author: person("dana") });
  await host.idle("T");
  assert.equal(host.turns("T").length, 0);
  assert.deepEqual(
    host
      .events("T")
      .filter((e) => e.type === "agent.handoff")
      .map((e) => e.type === "agent.handoff" && e.to),
    ["device"],
  );
  assert.equal(leases.get("T", Date.now()), null);
  device.recover("T");
  await device.idle("T");
  assert.equal(device.turns("T").length, 1);
  assert.equal(queue.list("T")[0]?.state, "done");
});

test("watches this channel: with no lead a watching agent acts unmentioned, logged as a routine", async () => {
  const p = scriptedProvider({ script: quiet });
  const engine = createTurnEngine({ holder: "host:s", openSession: p.openSession });
  engine.openThread({
    id: "C",
    kind: "channel",
    starter: "dana",
    agents: [
      { id: "scout", mode: "listen", watching: true },
      { id: "docs", mode: "listen" },
    ],
  });
  engine.receive({ threadId: "C", author: person("dana"), body: "new lead came in" });
  engine.receive({ threadId: "C", author: person("dana"), mentions: [person("sam")], body: "@sam ok?" });
  await engine.idle("C");
  assert.deepEqual(
    engine.turns("C").map((t) => [t.agentId, t.routine]),
    [["scout", true]],
  );
});

test("modes: defaults, one lead per thread, and the composer line comes from route()", () => {
  assert.equal(defaultMode("chat"), "lead");
  assert.equal(defaultMode("ask"), "lead");
  assert.equal(defaultMode("channel"), "listen");
  assert.equal(defaultMode("thread"), "listen");
  assert.equal(defaultMode("thread", { startedByAgent: true }), "lead");
  assert.deepEqual(
    assignDefaults("channel", ["a", "b"]).map((a) => a.mode),
    ["listen", "listen"],
  );
  assert.deepEqual(
    assignDefaults("chat", ["a", "b"]).map((a) => a.mode),
    ["lead", "listen"],
  );
  const swapped = withMode(agents(), "docs", "lead");
  assert.deepEqual(
    swapped.map((a) => [a.id, a.mode]),
    [
      ["intake", "listen"],
      ["docs", "lead"],
      ["billing", "listen"],
    ],
  );
  assert.throws(() => withMode(agents(), "nobody", "lead"), RangeError);
  const engine = createTurnEngine({ holder: "host:s", openSession: scriptedProvider({ script: quiet }).openSession });
  assert.throws(
    () =>
      engine.openThread({
        id: "X",
        kind: "chat",
        starter: "d",
        agents: [
          { id: "a", mode: "lead" },
          { id: "b", mode: "lead" },
        ],
      }),
    RangeError,
  );
  engine.openThread(
    thread("T", {
      agents: [
        { id: "intake", name: "Intake", mode: "lead" },
        { id: "docs", name: "Docs", mode: "listen" },
      ],
    }),
  );
  assert.equal(engine.preview("T", { author: person("dana") }).line, "Intake will reply");
  assert.equal(engine.preview("T", { author: person("dana"), mentions: [agent("docs")] }).line, "Docs will reply");
  assert.equal(engine.preview("T", { author: person("dana"), mentions: [person("sam")] }).line, "");
  engine.setMode("T", "docs", "lead");
  assert.equal(engine.preview("T", { author: person("dana") }).line, "Docs will reply");
});

test("a queued message can be taken out of the queue (to edit it) and is then never answered; a message whose turn has started cannot", async () => {
  const hold = gate();
  const p = scriptedProvider({
    script: ok,
    beforeEvent: async (i) => {
      if (i === 0 && p.sessions.length === 1) await hold.wait;
    },
  });
  const engine = createTurnEngine({ holder: "host:s", openSession: p.openSession });
  engine.openThread(thread("T"));
  const first = engine.receive({ threadId: "T", author: person("dana"), body: "long job" });
  await until(() => p.sessions.length === 1);
  const waiting = engine.receive({ threadId: "T", author: person("dana"), body: "never mind this one" });
  assert.equal(engine.dropQueued("T", waiting.messageId), 1, "it was waiting");
  assert.equal(engine.dropQueued("T", waiting.messageId), 0, "and is gone");
  assert.equal(engine.dropQueued("T", first.messageId), 0, "the running turn's own message is not in the queue");
  // asked twice (the first answer got lost): the second asker must not be told it was read
  assert.equal(engine.droppedUnread("T", waiting.messageId), true);
  assert.equal(engine.droppedUnread("T", first.messageId), false, "the running turn read it");
  assert.equal(engine.droppedUnread("T", "msg_none"), false);
  hold.open();
  await engine.idle("T");
  assert.equal(engine.turns("T").length, 1, "the dropped message got no turn");
});

test("interrupt for a message that is already waiting runs it once, first, not twice", async () => {
  const hold = gate();
  const p = scriptedProvider({
    script: quiet,
    beforeEvent: async (i) => {
      if (i === 0 && p.sessions.length === 1) await hold.wait;
    },
  });
  const engine = createTurnEngine({ holder: "host:s", openSession: p.openSession });
  engine.openThread(thread("T"));
  engine.receive({ threadId: "T", author: person("dana"), body: "long job" });
  await until(() => p.sessions.length === 1);
  const waiting = engine.receive({ threadId: "T", author: person("dana"), body: "send me now" });
  await engine.interrupt("T", waiting.messageId);
  await engine.idle("T");
  const bodies = p.sessions.flatMap((s) => s.inputs.map((i) => i.trigger?.body));
  assert.equal(bodies.filter((b) => b === "send me now").length, 1, `answered once: ${JSON.stringify(bodies)}`);
});

test("crash after a Stop on a running turn: the row says stopping before the Stop answers, so the next host closes it as cancelled, says so once, and never runs it again", async () => {
  const clock = manualClock();
  const queue = createMemoryQueue();
  const leases = createMemoryLeases();
  const hold = gate();
  const pa = scriptedProvider({
    script: ok,
    beforeEvent: async (i) => {
      if (i === 0) await hold.wait;
    },
  });
  const a = createTurnEngine({ holder: "host:a", openSession: pa.openSession, queue, leases, now: clock.now });
  const pb = scriptedProvider({ script: ok });
  const b = createTurnEngine({
    holder: "host:b",
    openSession: pb.openSession,
    queue,
    leases,
    now: clock.now,
    lostTurn: (row) => `trn_row${row.qseq}`,
  });
  a.openThread(thread("T"));
  b.openThread(thread("T"));
  a.receive({ threadId: "T", author: person("dana") });
  await until(() => pa.sessions.length === 1);
  await a.stop("T");
  assert.equal(queue.list("T")[0]?.state, "stopping", "on the row before the Stop answered");
  // host a dies here, before its turn wound down
  clock.advance(21_000);
  assert.equal(b.recover("T"), true);
  await b.idle("T");
  assert.equal(pb.sessions.length, 0, "it never runs again");
  assert.equal(queue.list("T")[0]?.state, "cancelled");
  assert.deepEqual(
    b
      .events("T")
      .filter((e) => e.type === "turn.cancelled")
      .map((e) => (e as { turnId: string; asker?: string }).turnId + ":" + (e as { asker?: string }).asker),
    ["trn_row1:dana"],
    "the chat hears it stopped once, for the person it ran for",
  );
  hold.open();
});

test("crash after a Stop on a starting turn: the row says stopping, and the next host does not start it", async () => {
  const clock = manualClock();
  const queue = createMemoryQueue();
  const leases = createMemoryLeases();
  const pa = scriptedProvider({ script: ok });
  const a = createTurnEngine({
    holder: "host:a",
    openSession: pa.openSession,
    queue,
    leases,
    now: clock.now,
    resolveAccount: () => new Promise(() => undefined),
  });
  const pb = scriptedProvider({ script: ok });
  const b = createTurnEngine({
    holder: "host:b",
    openSession: pb.openSession,
    queue,
    leases,
    now: clock.now,
    lostTurn: (row) => `trn_row${row.qseq}`,
  });
  a.openThread(thread("T"));
  b.openThread(thread("T"));
  a.receive({ threadId: "T", author: person("dana") });
  await until(() => queue.list("T")[0]?.state === "running");
  const r = await a.stop("T");
  assert.equal(r.starting, 1);
  assert.equal(queue.list("T")[0]?.state, "stopping");
  clock.advance(21_000);
  assert.equal(b.recover("T"), true);
  await b.idle("T");
  assert.equal(pb.sessions.length, 0);
  assert.equal(pa.sessions.length, 0);
  assert.equal(b.events("T").filter((e) => e.type === "turn.cancelled").length, 1);
});

test("crash after a Stop: the stopped turn is closed once, and the message queued behind it runs on the next host", async () => {
  const clock = manualClock();
  const queue = createMemoryQueue();
  const leases = createMemoryLeases();
  const hold = gate();
  const pa = scriptedProvider({
    script: ok,
    beforeEvent: async (i) => {
      if (i === 0) await hold.wait;
    },
  });
  const a = createTurnEngine({ holder: "host:a", openSession: pa.openSession, queue, leases, now: clock.now });
  const pb = scriptedProvider({ script: ok });
  const b = createTurnEngine({
    holder: "host:b",
    openSession: pb.openSession,
    queue,
    leases,
    now: clock.now,
    lostTurn: (row) => `trn_row${row.qseq}`,
  });
  a.openThread(thread("T"));
  b.openThread(thread("T"));
  a.receive({ threadId: "T", author: person("dana") });
  await until(() => pa.sessions.length === 1);
  a.receive({ threadId: "T", author: person("dana") }); // the next message waits behind it
  await a.stop("T");
  clock.advance(21_000);
  assert.equal(b.recover("T"), true);
  await b.idle("T");
  assert.deepEqual(
    queue.list("T").map((r) => r.state),
    ["cancelled", "done"],
    "the stopped one closed, the next one ran",
  );
  assert.equal(pb.sessions.length, 1);
  assert.equal(b.events("T").filter((e) => e.type === "turn.cancelled").length, 1);
  hold.open();
});

test("stopTurn stops one turn by its queue row: a queued row is cancelled on the row, a running one is stopped and marked stopping first, another turn is untouched", async () => {
  const queue = createMemoryQueue();
  const hold = gate();
  const p = scriptedProvider({
    script: ok,
    beforeEvent: async (i) => {
      if (i === 0) await hold.wait;
    },
  });
  const e = createTurnEngine({ holder: "host:a", openSession: p.openSession, queue });
  e.openThread(thread("T"));
  e.receive({ threadId: "T", author: person("dana") });
  await until(() => p.sessions.length === 1);
  const second = e.wake("T", "intake", { about: "test", routine: true, from: "dana" });
  assert.equal(await e.stopTurn("T", second, "stop"), "queued");
  assert.equal(queue.list("T").find((r) => r.qseq === second)?.state, "cancelled");
  assert.equal(await e.stopTurn("T", 999, "stop"), null);
  const t0 = Date.now();
  assert.equal(await e.stopTurn("T", 1, "stop"), "running");
  assert.ok(Date.now() - t0 < 200, "answers at once");
  assert.equal(queue.list("T")[0]?.state, "stopping");
  hold.open();
  await e.idle("T");
  assert.deepEqual(
    queue.list("T").map((r) => r.state),
    ["cancelled", "cancelled"],
  );
});

test("a Stop during redelivery itself: the turn the next host brought back is stopped as it starts, and a further crash still does not run it", async () => {
  const clock = manualClock();
  const queue = createMemoryQueue();
  const leases = createMemoryLeases();
  const holdA = gate();
  const pa = scriptedProvider({
    script: ok,
    beforeEvent: async (i) => {
      if (i === 0) await holdA.wait;
    },
  });
  const a = createTurnEngine({ holder: "host:a", openSession: pa.openSession, queue, leases, now: clock.now });
  const pb = scriptedProvider({ script: ok });
  const b = createTurnEngine({
    holder: "host:b",
    openSession: pb.openSession,
    queue,
    leases,
    now: clock.now,
    resolveAccount: () => new Promise(() => undefined),
  }); // b dies while its redelivered turn reads its account
  const pc = scriptedProvider({ script: ok });
  const c = createTurnEngine({
    holder: "host:c",
    openSession: pc.openSession,
    queue,
    leases,
    now: clock.now,
    lostTurn: (row) => `trn_row${row.qseq}`,
  });
  for (const e of [a, b, c]) e.openThread(thread("T"));
  a.receive({ threadId: "T", author: person("dana") });
  await until(() => pa.sessions.length === 1);
  clock.advance(21_000); // a died with its turn running and untouched: b brings it back
  assert.equal(b.recover("T"), true);
  await until(() => queue.list("T")[0]?.state === "running");
  const r = await b.stop("T");
  assert.equal(r.starting, 1, "the Stop found the redelivered turn starting");
  assert.equal(queue.list("T")[0]?.state, "stopping");
  clock.advance(21_000); // b dies too
  assert.equal(c.recover("T"), true);
  await c.idle("T");
  assert.equal(pc.sessions.length + pb.sessions.length, 0, "it never runs");
  assert.equal(c.events("T").filter((e) => e.type === "turn.cancelled").length, 1);
  holdA.open();
});

test("the reason a turn was stopped (limit, interrupt, left, moved) is kept on its row, so the line after a restart says the right thing", async () => {
  const clock = manualClock();
  const queue = createMemoryQueue();
  const leases = createMemoryLeases();
  const hold = gate();
  const pa = scriptedProvider({
    script: ok,
    beforeEvent: async (i) => {
      if (i === 0) await hold.wait;
    },
  });
  const a = createTurnEngine({ holder: "host:a", openSession: pa.openSession, queue, leases, now: clock.now });
  const b = createTurnEngine({
    holder: "host:b",
    openSession: scriptedProvider({ script: ok }).openSession,
    queue,
    leases,
    now: clock.now,
    lostTurn: (row) => `trn_row${row.qseq}`,
  });
  a.openThread(thread("T"));
  b.openThread(thread("T"));
  a.receive({ threadId: "T", author: person("dana") });
  await until(() => pa.sessions.length === 1);
  await a.stop("T", { reason: "limit" });
  clock.advance(21_000);
  b.recover("T");
  await b.idle("T");
  assert.deepEqual(
    b
      .events("T")
      .filter((e) => e.type === "turn.cancelled")
      .map((e) => [(e as { reason?: string }).reason, (e as { qseq?: number }).qseq]),
    [["limit", 1]],
  );
  hold.open();
});

test("a Stop always answers, even when its row cannot be written (the turn still stops here)", async () => {
  const queue = createMemoryQueue();
  const broken = {
    ...queue,
    setState: (...args: Parameters<typeof queue.setState>) => {
      if (args[2] === "stopping") throw new Error("database is locked");
      queue.setState(...args);
    },
  };
  const hold = gate();
  const p = scriptedProvider({
    script: ok,
    beforeEvent: async (i) => {
      if (i === 0) await hold.wait;
    },
  });
  const logged: string[] = [];
  const e = createTurnEngine({
    holder: "host:a",
    openSession: p.openSession,
    queue: broken,
    log: (m) => {
      logged.push(m);
    },
  });
  e.openThread(thread("T"));
  e.receive({ threadId: "T", author: person("dana") });
  await until(() => p.sessions.length === 1);
  const r = await e.stop("T");
  assert.equal(r.stopped.length, 1, "the Stop answered and found the turn");
  assert.match(logged.join(" "), /could not be written/);
  hold.open();
  await e.idle("T");
  assert.equal(e.turns("T")[0]?.state, "cancelled");
});
