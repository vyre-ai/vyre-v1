// engine.turn.asked_by, a routine's turn: whose word it is (extra/threads.ts routineWord). The routine's own part is the agents module's (agents.routine_word).
import test from "node:test";
import assert from "node:assert/strict";
import { extraHandlers } from "../handlers/extra/index.ts";
import { contractErrors, harness } from "../fixtures/harness.ts";
import { ensure } from "../projections.ts";
import type { EngineCtx } from "../projections.ts";
import { ensureExtra } from "../handlers/extra/schema.ts";
import { routineRunOf } from "../handlers/routine-run.ts";

const T = "thr_r", A = "agt_dex", ME = "usr_maya";
function world(o: { word?: "hand" | "asked"; outside?: boolean; owner?: string; linked?: boolean; broken?: boolean; event?: boolean } = {}) {
  const h = harness();
  ensure(h.ctx.db);
  ensureExtra(h.ctx.db);
  const { qseq } = extraHandlers["engine.turn.enqueue"](h.server, { threadId: T, agentId: A, kind: "wake", from: ME });
  h.ctx.db.run("UPDATE engine_thread_queue SET routine = 1 WHERE qseq = ?", qseq);
  extraHandlers["engine.turn.start"](h.server, { threadId: T, agentId: A, qseq, placement: "host", engine: "x", model: "m" });
  routineRunOf(h.ctx, T, qseq); // makes its table
  h.ctx.db.run('CREATE TABLE IF NOT EXISTS "engine_routine_runs" ("run_id" TEXT PRIMARY KEY, "routine_id" TEXT NOT NULL, "thread_id" TEXT, "at" INTEGER NOT NULL)');
  h.ctx.db.run("INSERT INTO engine_routine_runs (run_id, routine_id, thread_id, at) VALUES ('run_1', 'rtn_1', ?, 1)", T);
  if (o.linked !== false)
    h.ctx.db.run("INSERT INTO engine_routine_turns (run_id, thread_id, agent_id, qseq, owner, state) VALUES ('run_1', ?, ?, ?, ?, 'queued')", T, A, qseq, o.owner ?? ME);
  const call = async (cap: string, i: unknown): Promise<unknown> => {
    if (o.broken) throw new Error("not now");
    if (cap === "gate.text.outside") return { outside: o.outside ? (i as { ids: string[] }).ids : [] };
    assert.deepEqual([cap, i], ["host.hook.call.agents.routine_word", { input: { routineId: "rtn_1" } }]);
    return o.word ? { word: o.word, ...(o.event ? { event: true } : {}) } : {};
  };
  const ask = () => extraHandlers["engine.turn.asked_by"]({ ...h.ctx, principal: { kind: "agent", id: A }, actingFor: ME, thread: T, depth: 1, call } as unknown as EngineCtx, {});
  return { h, qseq, ask };
}

test("the turn of a routine that is the person's own word says whose it is, and is still nobody's message", async () => {
  const out = await world({ word: "hand" }).ask();
  assert.deepEqual(out, { kind: "wake", routine: true, goalWake: "", routineBy: ME });
  assert.deepEqual(contractErrors("engine.turn.asked_by", "out", out), []);
  assert.equal((await world({ word: "asked" }).ask()).routineBy, ME);
});

test("a routine something from outside starts is the person's work, and its steps are looked at first", async () => {
  assert.deepEqual(await world({ word: "hand", event: true }).ask(), { kind: "wake", routine: true, goalWake: "", lookBy: ME });
  assert.equal((await world({ word: "asked", event: true, outside: true }).ask() as { lookBy?: string }).lookBy, undefined);
});

test("nobody's: a routine that is not their word, one of somebody else, one no run is known for, one that can not be read", async () => {
  for (const o of [{}, { word: "hand", owner: "usr_omar" }, { word: "hand", linked: false }, { word: "hand", broken: true }] as const)
    assert.equal((await world(o).ask()).routineBy, undefined, JSON.stringify(o));
});

test("written by the agent in a chat that had read outside words it is nobody's word; saved by the person's own hand it is theirs", async () => {
  assert.equal((await world({ word: "asked", outside: true }).ask()).routineBy, undefined);
  assert.equal((await world({ word: "hand", outside: true }).ask()).routineBy, ME);
});

test("a message of anybody that is read in the same turn takes it away", async () => {
  const w = world({ word: "hand" });
  const { qseq } = extraHandlers["engine.turn.enqueue"](w.h.server, { threadId: T, agentId: A, kind: "message", messageId: "msg_x", from: "usr_omar" });
  w.h.ctx.db.run("UPDATE engine_thread_queue SET state = 'consumed', folded_into = ? WHERE qseq = ?", w.qseq, qseq);
  assert.equal((await w.ask()).routineBy, undefined);
});
