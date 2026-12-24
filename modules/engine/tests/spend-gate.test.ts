// The check before each answer: background work is not an answer, so it neither uses up a person's daily answers nor is stopped by them; money limits still hold it.
import test from "node:test";
import assert from "node:assert/strict";
import { agentGate, forgetAdmitted } from "../handlers/spend-gate.ts";
import { capsSet } from "../handlers/spend.ts";
import { bindEngine } from "../projections.ts";
import type { EngineCtx } from "../projections.ts";
import { harness } from "../fixtures/harness.ts";

const DANA = "usr_dana";
function world() {
  forgetAdmitted();
  const h = harness();
  bindEngine({ turns: () => [] } as never);
  const made: Array<Record<string, unknown>> = [];
  const server = {
    ...h.server,
    call: async (cap: string, input: unknown) => {
      if (cap === "agents.line") return { line: [] };
      if (cap === "access.deciders") return { people: [DANA] };
      if (cap === "settings.get") return { row: { value: 0 } };
      if (cap !== "tasks.create") throw new Error(`unexpected ${cap}`);
      made.push(input as Record<string, unknown>);
      return { task: { id: "tsk_1" } };
    },
  } as unknown as EngineCtx;
  const ask = (threadId: string | undefined, turnId: string) => agentGate(server, { agentId: "agt_a", ...(threadId === undefined ? {} : { threadId }), asker: DANA, turnId });
  return { h, server, made, ask };
}

test("background work does not take one of a person's daily answers, and is not stopped when they are used up", async () => {
  const w = world();
  capsSet(w.h.ctx, { scope: "person", scopeId: DANA, caps: { turnsPerDay: 1 } });
  assert.deepEqual(await w.ask(undefined, "trn_job1"), {});
  assert.deepEqual(await w.ask("thr_1", "trn_1"), {}, "the one answer of the day is still there");
  assert.match((await w.ask("thr_2", "trn_2")).line ?? "", /You have used your daily answers limit/);
  assert.deepEqual(await w.ask(undefined, "trn_job2"), {});
});

test("a money limit stops background work too, and its question points at no chat", async () => {
  const w = world();
  capsSet(w.h.ctx, { scope: "person", scopeId: DANA, caps: { dayMicros: 100 } });
  w.h.db.run("INSERT INTO engine_usage (turn_id, thread_id, agent_id, person_id, model, at, tokens_in, tokens_out, cost_micros) VALUES ('trn_0', 'thr_1', 'agt_a', ?, 'm', ?, 1, 1, 100)", DANA, w.h.ctx.now());
  assert.match((await w.ask(undefined, "trn_job")).line ?? "", /You have used your daily limit/);
  assert.equal(w.made.length, 1);
  assert.equal("source" in w.made[0]!, false);
});
