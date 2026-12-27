// A Stop that may reach only the turns one person asked for (a guest's, lead ruling 14 Nov 2026): running, starting, queued and parked turns are all filtered by who asked.
import test from "node:test";
import assert from "node:assert/strict";
import { createTurnEngine, scriptedProvider, toolRunnerFrom } from "../src/turn-engine/index.ts";
import type { DriverEvent, EngineAgent, OpenThread } from "../src/turn-engine/index.ts";
import { gate, until } from "../src/turn-engine/harness.ts";

const person = (id: string) => ({ kind: "person" as const, id });
const agent = (id: string) => ({ kind: "agent" as const, id });
const agents = (): EngineAgent[] => [
  { id: "dex", mode: "lead" },
  { id: "nova", mode: "listen" },
];
const thread = (): OpenThread => ({ id: "T", kind: "chat", starter: "dana", agents: agents() });
const says: DriverEvent[] = [{ type: "text", text: "ok" }, { type: "done" }];
const state = (e: ReturnType<typeof createTurnEngine>, id: string): string | undefined =>
  e.turns("T").find((t) => t.agentId === id)?.state;

test("askedBy: a Stop reaches only the running turns that person asked for", async () => {
  const hold = gate();
  const p = scriptedProvider({
    script: says,
    beforeEvent: async (i) => {
      if (i === 0) await hold.wait;
    },
  });
  const engine = createTurnEngine({ holder: "host:s", openSession: p.openSession });
  engine.openThread(thread());
  engine.receive({ threadId: "T", author: person("dana"), mentions: [agent("dex")], body: "a" });
  engine.receive({ threadId: "T", author: person("sam"), mentions: [agent("nova")], body: "b" });
  await until(() => p.sessions.length === 2);
  const none = await engine.stop("T", { agentId: "dex", askedBy: "sam" });
  assert.deepEqual(none.stopped, [], "Sam did not ask Dex");
  const mine = await engine.stop("T", { clearQueue: true, askedBy: "sam" });
  assert.deepEqual(
    mine.stopped.map((x) => x.agentId),
    ["nova"],
  );
  hold.open();
  await engine.idle("T");
  assert.deepEqual([state(engine, "dex"), state(engine, "nova")], ["completed", "cancelled"]);
});

test("askedBy: queued rows and a turn still starting are the asker's alone", async () => {
  const slow = gate();
  const p = scriptedProvider({ script: says });
  const engine = createTurnEngine({
    holder: "host:s",
    openSession: p.openSession,
    admit: async ({ agentId }) => {
      if (agentId === "dex") await slow.wait;
      return null;
    },
  });
  engine.openThread(thread());
  engine.receive({ threadId: "T", author: person("dana"), mentions: [agent("dex")], body: "a" }); // starting
  engine.receive({ threadId: "T", author: person("sam"), mentions: [agent("dex")], body: "b" }); // queued behind it
  engine.receive({ threadId: "T", author: person("dana"), mentions: [agent("dex")], body: "c" }); // queued behind it
  await until(() => engine.queue("T").some((r) => r.state === "running"));
  const r = await engine.stop("T", { clearQueue: true, askedBy: "sam" });
  assert.equal(r.starting ?? 0, 0, "the turn that is starting is Dana's");
  assert.deepEqual(
    r.dropped.map((x) => x.from),
    ["sam"],
    "only Sam's queued message is dropped",
  );
  const d = await engine.stop("T", { clearQueue: true, askedBy: "dana" });
  assert.equal(d.starting, 1, "Dana's own starting turn is marked");
  slow.open();
  await engine.idle("T");
});

test("a stopped turn says who stopped it: the one who pressed Stop, the one whose new message stopped it, or the system", async () => {
  const hold = gate();
  const p = scriptedProvider({
    script: says,
    beforeEvent: async (i) => {
      if (i === 0) await hold.wait;
    },
  });
  const engine = createTurnEngine({ holder: "host:s", openSession: p.openSession });
  engine.openThread(thread());
  engine.receive({ threadId: "T", author: person("dana"), mentions: [agent("dex")], body: "a" });
  engine.receive({ threadId: "T", author: person("dana"), mentions: [agent("nova")], body: "b" });
  await until(() => p.sessions.length === 2);
  await engine.stop("T", { agentId: "dex", by: { id: "usr_maya", kind: "person" } });
  await engine.stop("T", { agentId: "nova", reason: "limit" });
  hold.open();
  await engine.idle("T");
  const by = (id: string) => {
    const e = engine.events("T").find((x) => x.type === "turn.cancelled" && x.agentId === id);
    return e && e.type === "turn.cancelled" ? e.stoppedBy : "none";
  };
  assert.deepEqual(by("dex"), { id: "usr_maya", kind: "person" });
  assert.deepEqual(by("nova"), { id: "system", kind: "system" }, "a limit is the system's");
});

test("stop and send names the person who sent", async () => {
  const hold = gate();
  const p = scriptedProvider({
    script: says,
    beforeEvent: async (i) => {
      if (i === 0) await hold.wait;
    },
  });
  const engine = createTurnEngine({ holder: "host:s", openSession: p.openSession });
  engine.openThread(thread());
  engine.receive({ threadId: "T", author: person("dana"), mentions: [agent("dex")], body: "a" });
  engine.receive({ threadId: "T", author: person("dana"), mentions: [agent("nova")], body: "b" });
  await until(() => p.sessions.length === 2);
  const m = engine.receive(
    { threadId: "T", author: person("sam"), mentions: [agent("dex")], body: "stop, do this" },
    { interrupt: true },
  );
  assert.ok(m.qseqs.length > 0);
  hold.open();
  await engine.idle("T");
  const named = engine.events("T").filter((x) => x.type === "turn.cancelled");
  assert.equal(named.length, 2, "it stops every turn of the chat");
  for (const e of named) assert.deepEqual((e as { stoppedBy?: unknown }).stoppedBy, { id: "sam", kind: "person" });
});

test("a stop that does not say who pressed it carries no stopper", async () => {
  const hold = gate();
  const p = scriptedProvider({
    script: says,
    beforeEvent: async (i) => {
      if (i === 0) await hold.wait;
    },
  });
  const engine = createTurnEngine({ holder: "host:s", openSession: p.openSession });
  engine.openThread(thread());
  engine.receive({ threadId: "T", author: person("dana"), mentions: [agent("dex")], body: "a" });
  await until(() => p.sessions.length === 1);
  await engine.stop("T", { agentId: "dex" });
  hold.open();
  await engine.idle("T");
  const e = engine.events("T").find((x) => x.type === "turn.cancelled")!;
  assert.equal("stoppedBy" in e, false);
});

test("askedBy: a parked turn (waiting on an approval) is released only by the person who asked it", async () => {
  const p = scriptedProvider({
    script: (_i, spec) => [
      { type: "tool_call", id: `c_${spec.agent.id}`, name: "mail_send", input: {} },
      { type: "done" },
    ],
  });
  const engine = createTurnEngine({
    holder: "host:s",
    openSession: p.openSession,
    callTool: toolRunnerFrom(async (c) => ({
      kind: "held",
      result: { ok: false, content: { held: true } },
      taskId: `tsk_${c.id}`,
    })),
  });
  engine.openThread(thread());
  engine.receive({ threadId: "T", author: person("dana"), mentions: [agent("dex")], body: "a" });
  engine.receive({ threadId: "T", author: person("sam"), mentions: [agent("nova")], body: "b" });
  await engine.idle("T");
  assert.deepEqual(
    engine
      .waiting("T")
      .map((w) => w.agentId)
      .sort(),
    ["dex", "nova"],
    "both turns are parked on an approval",
  );
  const r = await engine.stop("T", { clearQueue: true, askedBy: "sam" });
  assert.deepEqual(
    r.released.map((x) => x.agentId),
    ["nova"],
    "Sam's Stop all releases only Sam's parked turn",
  );
  assert.deepEqual(
    engine.waiting("T").map((w) => w.agentId),
    ["dex"],
    "Dana's approval is still waiting",
  );
});

test("stop and send with a message cancels only what the caller may reach: a guest's own turns, a bare agent's own turn", async () => {
  for (const reach of [{ askedBy: "sam" }, { onlyAgent: "nova" }]) {
    const hold = gate();
    const p = scriptedProvider({
      script: says,
      beforeEvent: async (i) => {
        if (i === 0) await hold.wait;
      },
    });
    const engine = createTurnEngine({ holder: "host:s", openSession: p.openSession });
    engine.openThread(thread());
    engine.receive({ threadId: "T", author: person("dana"), mentions: [agent("dex")], body: "a" });
    engine.receive({ threadId: "T", author: person("sam"), mentions: [agent("nova")], body: "b" });
    await until(() => p.sessions.length === 2);
    const again = engine.receive({
      threadId: "T",
      author: person("sam"),
      mentions: [agent("nova")],
      body: "stop, do this",
    });
    const out = await engine.interrupt(
      "T",
      again.messageId,
      undefined,
      "askedBy" in reach ? reach.askedBy : undefined,
      "onlyAgent" in reach ? reach.onlyAgent : undefined,
    );
    assert.deepEqual(
      out.cancelled.map((x) => x.agentId),
      ["nova"],
    );
    hold.open();
    await engine.idle("T");
    assert.equal(state(engine, "dex"), "completed", "Dana's turn was not cancelled");
    assert.equal(engine.turns("T").find((t) => t.agentId === "nova")?.state, "cancelled");
  }
});

/** The agents that had a turn for this message, one entry for each turn. */
const readBy = (e: ReturnType<typeof createTurnEngine>, messageId: string): string[] =>
  e.queue("T").filter((r) => r.messageId === messageId && r.state === "done").map((r) => r.agentId);

/** Dex and Nova both work for Dana until their hold is opened. */
async function bothWork() {
  const hold = gate();
  const p = scriptedProvider({
    script: says,
    beforeEvent: async (i, _e, spec) => {
      if (i === 0 && p.sessions.filter((s) => s.spec.agent.id === spec.agent.id).length === 1) await hold.wait;
    },
  });
  const engine = createTurnEngine({ holder: "host:s", openSession: p.openSession });
  engine.openThread(thread());
  engine.receive({ threadId: "T", author: person("dana"), mentions: [agent("dex")], body: "a" });
  engine.receive({ threadId: "T", author: person("dana"), mentions: [agent("nova")], body: "b" });
  await until(() => p.sessions.length === 2);
  const states = (id: string) => engine.turns("T").filter((t) => t.agentId === id).map((t) => t.state);
  return { engine, hold, states };
}

test("a waiting message sent now cuts only the agent it waits for: the other one works on", async () => {
  const { engine, hold, states } = await bothWork();
  const m = engine.receive({ threadId: "T", author: person("dana"), mentions: [agent("nova")], body: "blue instead" });
  const out = await engine.interrupt("T", m.messageId, { id: "dana", kind: "person" });
  assert.deepEqual(out.cancelled.map((x) => x.agentId), ["nova"]);
  assert.equal(out.queued, true);
  hold.open();
  await engine.idle("T");
  // Dex leads this chat, so Nova's answer may give it a turn of its own afterwards: what counts is that none of Dex's was cut
  assert.deepEqual([states("dex")[0], states("dex").includes("cancelled")], ["completed", false], "Dex was not cut");
  assert.deepEqual(states("nova"), ["cancelled", "completed"], "Nova stopped and read the message");
  assert.deepEqual(readBy(engine, m.messageId), ["nova"], "Nova alone read it, once");
});

test("a message that waits for both, sent now, goes to both", async () => {
  const { engine, hold, states } = await bothWork();
  const m = engine.receive({ threadId: "T", author: person("dana"), body: "both of you: blue" });
  assert.deepEqual([...m.responders].sort(), ["dex", "nova"], "it steers both");
  const out = await engine.interrupt("T", m.messageId);
  assert.deepEqual(out.cancelled.map((x) => x.agentId).sort(), ["dex", "nova"]);
  hold.open();
  await engine.idle("T");
  assert.deepEqual(states("dex"), ["cancelled", "completed"]);
  assert.deepEqual(states("nova"), ["cancelled", "completed"], "Nova is not left without the message it waited for");
});

test("sent now after it was taken back to be changed: nobody is cut and the old words are not read", async () => {
  const { engine, hold, states } = await bothWork();
  const m = engine.receive({ threadId: "T", author: person("dana"), mentions: [agent("nova")], body: "blue instead" });
  assert.equal(engine.dropQueued("T", m.messageId), 1);
  const out = await engine.interrupt("T", m.messageId);
  assert.deepEqual([out.cancelled, out.queued], [[], false]);
  hold.open();
  await engine.idle("T");
  assert.equal([...states("dex"), ...states("nova")].includes("cancelled"), false, "nobody was cut");
  assert.deepEqual(readBy(engine, m.messageId), [], "nobody read it");
});

test("sent now, taken back, and sent now again: the old words stay unread", async () => {
  const { engine, hold } = await bothWork();
  const m = engine.receive({ threadId: "T", author: person("dana"), mentions: [agent("nova")], body: "blue instead" });
  const pressed = engine.interrupt("T", m.messageId);
  assert.equal(engine.dropQueued("T", m.messageId), 1, "it still waits for Nova to stop");
  await pressed;
  const out = await engine.interrupt("T", m.messageId);
  assert.deepEqual([out.cancelled, out.queued], [[], false]);
  hold.open();
  await engine.idle("T");
  assert.deepEqual(readBy(engine, m.messageId), [], "nobody read it");
});

test("a message whose turn was stopped can still be sent now again", async () => {
  const { engine, hold } = await bothWork();
  const b = engine.turns("T").find((t) => t.agentId === "nova")!;
  const row = engine.queue("T").find((r) => r.agentId === "nova")!;
  assert.equal(b.state, "running");
  await engine.stop("T", { agentId: "nova" });
  hold.open();
  await engine.idle("T");
  const out = await engine.interrupt("T", row.messageId!);
  assert.equal(out.queued, true);
  await engine.idle("T");
  assert.equal(engine.queue("T").filter((r) => r.messageId === row.messageId && r.state === "done").length, 1);
});

test("sent now a moment too late, when its agent already reads it: nobody is cut and it is not read twice", async () => {
  const hold = gate();
  const p = scriptedProvider({
    script: says,
    beforeEvent: async (i) => {
      if (i === 0) await hold.wait;
    },
  });
  const engine = createTurnEngine({ holder: "host:s", openSession: p.openSession });
  engine.openThread(thread());
  engine.receive({ threadId: "T", author: person("dana"), mentions: [agent("dex")], body: "a" });
  const m = engine.receive({ threadId: "T", author: person("dana"), mentions: [agent("nova")], body: "b" });
  await until(() => p.sessions.length === 2);
  const out = await engine.interrupt("T", m.messageId);
  assert.deepEqual([out.cancelled, out.queued], [[], false]);
  hold.open();
  await engine.idle("T");
  assert.equal(engine.turns("T").some((t) => t.state === "cancelled"), false);
  assert.deepEqual(readBy(engine, m.messageId), ["nova"], "read once");
});

test("sent now after its agent has answered: the other agent works on and it is not read again", async () => {
  const hold = gate();
  const p = scriptedProvider({
    script: says,
    beforeEvent: async (i, _e, spec) => {
      if (i === 0 && spec.agent.id === "dex") await hold.wait;
    },
  });
  const engine = createTurnEngine({ holder: "host:s", openSession: p.openSession });
  engine.openThread(thread());
  engine.receive({ threadId: "T", author: person("dana"), mentions: [agent("dex")], body: "a" });
  const m = engine.receive({ threadId: "T", author: person("dana"), mentions: [agent("nova")], body: "b" });
  await until(() => readBy(engine, m.messageId).length === 1);
  const out = await engine.interrupt("T", m.messageId);
  assert.deepEqual([out.cancelled, out.queued], [[], false]);
  hold.open();
  await engine.idle("T");
  assert.equal(engine.turns("T").some((t) => t.state === "cancelled"), false, "nobody was cut");
  assert.deepEqual(readBy(engine, m.messageId), ["nova"], "read once");
});

test("sent now while its agent reads it together with a newer one: nobody is cut and neither is read twice", async () => {
  const { engine, hold, states } = await bothWork();
  const first = engine.receive({ threadId: "T", author: person("dana"), mentions: [agent("nova")], body: "one" });
  const second = engine.receive({ threadId: "T", author: person("dana"), mentions: [agent("nova")], body: "two" });
  const rowOf = (id: string) => engine.queue("T").find((r) => r.messageId === id)!;
  await engine.stop("T", { agentId: "nova", keepQueued: true });
  // the moment the two are taken together, before their turn runs
  await until(() => rowOf(first.messageId).state === "consumed" && rowOf(second.messageId).state !== "queued");
  const out = await engine.interrupt("T", first.messageId);
  assert.deepEqual([out.cancelled, out.queued], [[], false]);
  hold.open();
  await engine.idle("T");
  assert.equal(states("dex").includes("cancelled"), false, "Dex was not cut");
  assert.equal(engine.queue("T").filter((r) => r.messageId === first.messageId).length, 1, "it was not put in the queue again");
});
