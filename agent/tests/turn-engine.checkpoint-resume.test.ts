// A question about one parked turn continues that turn and no other: two turns of one agent in one chat are paused, and resuming by queue number goes on with exactly that one (the other waits for its own
// answer or for a raised limit).
import test from "node:test";
import assert from "node:assert/strict";
import { createTurnEngine, createMemoryQueue, scriptedProvider } from "../src/turn-engine/index.ts";
import { createMemoryJournal } from "../src/turn-engine/journal.ts";

const person = { kind: "person" as const, id: "dana" };

test("resuming with a queue number resumes that one paused turn, and the other stays paused", async () => {
  const queue = createMemoryQueue();
  const journal = createMemoryJournal();
  const p = scriptedProvider({ script: [{ type: "text", text: "working" }, { type: "error", code: "engine.checkpoint", message: "200 steps" }] });
  const e = createTurnEngine({ holder: "host:a", openSession: p.openSession, queue, journal, toolSafety: () => "read" });
  e.openThread({ id: "T", kind: "chat", starter: "dana", agents: [{ id: "a", mode: "lead" }] });
  e.receive({ threadId: "T", author: person, mentions: [], body: "first" });
  await e.idle("T");
  e.receive({ threadId: "T", author: person, mentions: [], body: "second" });
  await e.idle("T");
  const rows = e.paused("T");
  assert.equal(rows.length, 2, "both turns are parked");
  const [first, second] = rows.map((r) => r.qseq);
  const done = e.resumePaused("T", { agentId: "a", qseq: second! });
  assert.deepEqual(done, { resumed: 1, lost: 0 });
  await e.idle("T");
  assert.ok(e.paused("T").some((r) => r.qseq === first), "the first is still paused: it was not the one asked about");
  assert.deepEqual(e.resumePaused("T", { qseq: 9999 }), { resumed: 0, lost: 0 }, "a number that names no paused turn resumes nothing");
});
