// A turn the stuck rule ended (agent/src/engine/loop.ts, error code engine.stuck) is recorded as stopped by the system with the reason "stuck": not completed and not failed.
// The agent is told so on its next turn, in words that do not blame a person.
import test from "node:test";
import assert from "node:assert/strict";
import { createTurnEngine, scriptedProvider } from "../src/turn-engine/index.ts";
import { stopNote } from "../src/turn-engine/engine.ts";

const person = { kind: "person" as const, id: "dana" };

test("a turn ended by the stuck rule is cancelled with the reason stuck, by the system: neither completed nor failed", async () => {
  const p = scriptedProvider({
    script: [{ type: "text", text: "trying" }, { type: "error", code: "engine.stuck", message: "The same step 4 times in a row: records_list." }],
  });
  const engine = createTurnEngine({ holder: "host:s", openSession: p.openSession });
  engine.openThread({ id: "T", kind: "chat", starter: "dana", agents: [{ id: "a", mode: "lead" }] });
  engine.receive({ threadId: "T", author: person, mentions: [], body: "go" });
  await engine.idle("T");
  const types = engine.events("T").map((e) => e.type);
  assert.ok(types.includes("turn.cancelled"), JSON.stringify(types));
  assert.ok(!types.includes("turn.completed"), "not finished");
  assert.ok(!types.includes("turn.failed"), "not failed");
  const e = engine.events("T").find((x) => x.type === "turn.cancelled") as { reason?: string; stoppedBy?: { kind: string; id: string } };
  assert.equal(e.reason, "stuck");
  assert.deepEqual(e.stoppedBy, { id: "system", kind: "system" });
});

test("the next turn is told the stuck turn was stopped for repeating itself, and that no person pressed Stop", () => {
  const note = stopNote("stuck", "Find the leads");
  assert.match(note, /same step four times in a row/);
  assert.doesNotMatch(note, /the person/);
  assert.match(note, /Find the leads/);
});

test("a turn that reached its checkpoint is parked as paused, kept, not completed and not failed, and can be continued", async () => {
  const p = scriptedProvider({
    script: [{ type: "text", text: "working" }, { type: "error", code: "engine.checkpoint", message: "200 steps and 90000 tokens in one turn." }],
  });
  const engine = createTurnEngine({ holder: "host:s", openSession: p.openSession });
  engine.openThread({ id: "T", kind: "chat", starter: "dana", agents: [{ id: "a", mode: "lead" }] });
  engine.receive({ threadId: "T", author: person, mentions: [], body: "go" });
  await engine.idle("T");
  const types = engine.events("T").map((e) => e.type);
  assert.ok(types.includes("turn.cancelled"), JSON.stringify(types));
  assert.ok(!types.includes("turn.completed") && !types.includes("turn.failed"));
  assert.equal(engine.paused("T").length, 1, "its place in the queue is kept for Continue");
});

test("a turn parked at its ceiling raises the one ask once, with the turn; a failing ask does not fail the turn; and the parked turn goes on when the answer resumes it", async () => {
  const { createMemoryQueue } = await import("../src/turn-engine/index.ts");
  const { createMemoryJournal } = await import("../src/turn-engine/journal.ts");
  const queue = createMemoryQueue();
  const journal = createMemoryJournal();
  const asked: Array<{ agentId: string; asker: string; threadId: string }> = [];
  const first = scriptedProvider({ script: [{ type: "text", text: "working" }, { type: "error", code: "engine.checkpoint", message: "200 steps" }] });
  const a = createTurnEngine({
    holder: "host:a",
    openSession: first.openSession,
    queue,
    journal,
    toolSafety: () => "read",
    onCheckpoint: (turn) => {
      asked.push({ agentId: turn.agentId, asker: turn.asker, threadId: turn.threadId });
      throw new Error("the ask could not be made");
    },
  });
  a.openThread({ id: "T", kind: "chat", starter: "dana", agents: [{ id: "a", mode: "lead" }] });
  a.receive({ threadId: "T", author: person, mentions: [], body: "go" });
  await a.idle("T");
  assert.deepEqual(asked, [{ agentId: "a", asker: "dana", threadId: "T" }], "asked once, for the person the turn runs for");
  assert.equal(a.turns("T")[0]!.state, "cancelled", "the turn is parked, not failed, although the ask threw");
  assert.equal(a.paused("T").length, 1);
  // the answer: the same engine's resume, which is what runs.node.control and engine.resume_paused do
  const second = scriptedProvider({ script: [{ type: "text", text: "Finished." }, { type: "done" }] });
  const b = createTurnEngine({ holder: "host:a", openSession: second.openSession, queue, journal, toolSafety: () => "read", lostTurn: () => a.turns("T")[0]!.id });
  b.openThread({ id: "T", kind: "chat", starter: "dana", agents: [{ id: "a", mode: "lead" }] });
  assert.deepEqual(b.resumePaused("T"), { resumed: 1, lost: 0 });
  await b.idle("T");
  assert.equal(b.turns("T").at(-1)?.state, "completed", "it went on and finished");
  assert.equal(b.paused("T").length, 0);
});
