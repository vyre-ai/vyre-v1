// K9 end to end, short of a booted daemon: the real budget (kernel), the daemon's step budget port (ledger bound to engine.spend.* and the project's goals), the engine's stepReserve and recordStep. A project whose
// goal has a $0.05 budget lets two steps of $0.022 run, refuses the third with the plain line, writes no row for it, and three steps that start together cannot overshoot.
import test from "node:test";
import assert from "node:assert/strict";
import { createStepBudgetPort } from "../../../host/src/daemon/step-budget-port.ts";
import { recordByWork, stepReserve } from "../step-reserve.ts";

const KEY = { kind: "api_key", driver: "anthropic", provider: "anthropic" };
// 1000 output tokens at 20 and 500 prompt tokens at 4 per million: a ceiling of 22,000 micros, and a step that uses all of it costs 22,000
const SPEND = (n: number) => ({ stepId: `stp_${n}`, turnId: "trn_1", asker: "usr_a", agentId: "agt_max", model: "claude-opus-5-5", maxOutputTokens: 1000, promptTokens: 500 });
const FULL = { inputTokens: 500, outputTokens: 1000, cacheReadTokens: 0, cacheWriteTokens: 0 };

const threads: Record<string, { scopeType: string; scopeId?: string }> = { thr_a: { scopeType: "project", scopeId: "prj_a" } };

function world(goalMicros: number) {
  const rows: { projectId: string | null; costMicros: number; stepId: string }[] = [];
  const used = (scope: string) => rows.filter((r) => scope === "space" || scope === `project:${r.projectId}`).reduce((n, r) => n + r.costMicros, 0);
  const asks: unknown[] = [];
  const jobs: unknown[] = [];
  const call = async (cap: string, input: unknown): Promise<unknown> => {
    const i = input as Record<string, unknown>;
    switch (cap) {
      case "engine.spend.used":
        return { micros: used(i["scope"] as string) };
      case "engine.spend.limits_of":
        return { scopes: [] };
      case "engine.spend.limit":
        return { micros: null };
      case "goals.project_budgets":
        return { goals: [{ goalId: "gol_a", budgetMicros: goalMicros, startedAt: 1 }] };
      case "goals.get":
        return { goal: { title: "Brief", owner: "usr_dana", createdAt: 1, budget: { spendMicros: goalMicros } } };
      case "goals.budget_card":
      case "engine.spend.ask_raise":
        return asks.push(i), {};
      case "engine.spend.charge":
        return jobs.push([i["reason"], i["projectId"], i["micros"], i["personId"], i["agentId"]]), {};
      case "engine.turn.record_usage":
        return rows.push({ projectId: (i["projectId"] as string | null | undefined) ?? null, costMicros: i["costMicros"] as number, stepId: i["stepId"] as string }), {};
      default:
        throw new Error(`unexpected ${cap}`);
    }
  };
  const port = createStepBudgetPort({ now: () => 1_000, mayUse: () => true, call, callAs: async (_p, cap, input) => (cap === "threads.get" ? { thread: threads[(input as { threadId: string }).threadId] } : call(cap, input)) });
  const one = stepReserve(port, { account: KEY, line: (h) => port.line(h), record: recordByWork(call, { model: "claude-opus-5-5" }) });
  // one connection for every chat, as the warm pool has it: the chat comes with the step
  const reserveFor = (threadId: string) => (s: ReturnType<typeof SPEND>) => one({ ...s, threadId });
  return { rows, asks, jobs, reserveFor, used };
}

test("a project with a goal budget of $0.05: two $0.022 steps run, the third is refused with the plain line, writes no row and is asked once", async () => {
  const w = world(50_000);
  const reserve = w.reserveFor("thr_a");
  for (const n of [1, 2]) {
    const r = await reserve(SPEND(n));
    assert.equal(r.ok, true, `step ${n}`);
    if (r.ok) await r.settle(FULL);
  }
  assert.deepEqual(w.rows.map((r) => [r.stepId, r.projectId, r.costMicros]), [["stp_1", "prj_a", 22_000], ["stp_2", "prj_a", 22_000]]);
  const third = await reserve(SPEND(3));
  assert.equal(third.ok, false);
  assert.match(third.ok === false ? third.message : "", /This project's budget of \$0\.05 would be passed.*Raise it to go on\./);
  assert.equal(w.rows.length, 2, "nothing was spent on the refused step");
  assert.equal(w.asks.length, 1);
});

test("three steps that start together against $0.05 admit two, and the used figure never passes the budget", async () => {
  const w = world(50_000);
  const reserve = w.reserveFor("thr_a");
  const got = await Promise.all([1, 2, 3].map((n) => reserve(SPEND(n))));
  assert.equal(got.filter((g) => g.ok).length, 2);
  for (const g of got) if (g.ok) await g.settle(FULL);
  assert.ok(w.used("project:prj_a") <= 50_000);
});

test("a step that fails with no output is released, and what it held is free for the next step", async () => {
  const w = world(30_000);
  const reserve = w.reserveFor("thr_a");
  const first = await reserve(SPEND(1));
  assert.ok(first.ok);
  if (first.ok) first.release();
  const second = await reserve(SPEND(2));
  assert.equal(second.ok, true);
  assert.equal(w.rows.length, 0);
});

test("a chat that is moved out of its project while a step runs still charges the project", async () => {
  const w = world(50_000);
  const reserve = w.reserveFor("thr_a");
  const r = await reserve(SPEND(1));
  assert.ok(r.ok);
  threads["thr_a"] = { scopeType: "space" }; // moved out
  try {
    if (r.ok) await r.settle(FULL);
  } finally {
    threads["thr_a"] = { scopeType: "project", scopeId: "prj_a" };
  }
  assert.equal(w.rows[0]!.projectId, "prj_a");
  assert.equal(w.used("project:prj_a"), 22_000);
});

test("a one-shot job and a project's chat share one connection: the job counts against the Space for the person who pays, the chat against its project", async () => {
  const w = world(50_000);
  for (const [n, thread] of [[1, "oneshot_1"], [2, "thr_a"], [3, "oneshot_2"]] as const) {
    const r = await w.reserveFor(thread)(SPEND(n));
    assert.ok(r.ok);
    if (r.ok) await r.settle(FULL);
  }
  assert.deepEqual(w.jobs, [["one_shot", null, 22_000, "usr_a", "agt_max"], ["one_shot", null, 22_000, "usr_a", "agt_max"]]);
  assert.deepEqual(w.rows.map((r) => [r.stepId, r.projectId]), [["stp_2", "prj_a"]]);
});
