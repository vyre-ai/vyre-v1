// K9, money at the door: reserve the step's ceiling, settle to what it cost. The law: a budget cannot be passed, by one step or by many at once, and a step with no project counts against the Space.
// Every doubtful figure fails closed, and a hold never becomes free money (b3 K9-1 to K9-6).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../src/clock/index.ts";
import { BudgetError, budgetLine, createBudget, MAX_HOLD_MS, projectScope, SPACE_SCOPE } from "../src/door/budget.ts";
import type { BudgetHit, BudgetSource } from "../src/door/budget.ts";

const M = 1_000_000;
const tick = () => new Promise<void>((r) => setImmediate(r));

function ledger(limits: Record<string, number | null>, used: Record<string, number> = {}) {
  const spent: Record<string, number> = { ...used };
  const asked: BudgetHit[] = [];
  const charged: { project: string | null; micros: number }[] = [];
  const record = (project: string | null, micros: number) => {
    spent[SPACE_SCOPE] = (spent[SPACE_SCOPE] ?? 0) + micros;
    if (project !== null) spent[projectScope(project)] = (spent[projectScope(project)] ?? 0) + micros;
  };
  const source: BudgetSource = {
    // reads take a turn of the event loop, as a database read does, so steps that start together really interleave
    used: async (s) => (await tick(), spent[s] ?? 0),
    limit: async (s) => (await tick(), limits[s] ?? null),
    asked: (h) => void asked.push(h),
    charge: ({ project, micros }) => {
      charged.push({ project, micros });
      record(project, micros);
    },
  };
  return { source, asked, spent, record, charged };
}
const rig = (limits: Record<string, number | null>, used: Record<string, number> = {}) => {
  const l = ledger(limits, used);
  const clock = createTestClock();
  return { ...l, clock, budget: createBudget(l.source, clock) };
};

test("K9: two steps that start together cannot both spend the last of a budget", async () => {
  const { budget } = rig({ [SPACE_SCOPE]: 100 * M });
  const [a, b] = await Promise.all([
    budget.reserve({ project: "prj_a", ceilingMicros: 60 * M }),
    budget.reserve({ project: "prj_a", ceilingMicros: 60 * M }),
  ]);
  assert.equal([a, b].filter((r) => r.ok).length, 1);
  assert.ok(budget.open(SPACE_SCOPE) <= 100 * M);
});

test("K9: ten parallel steps against a budget never hold more than it has, and as many fit as fit", async () => {
  const { budget } = rig({ [SPACE_SCOPE]: 100 * M });
  const got = await Promise.all(Array.from({ length: 10 }, () => budget.reserve({ project: null, ceilingMicros: 30 * M })));
  assert.equal(got.filter((r) => r.ok).length, 3);
  assert.equal(budget.open(SPACE_SCOPE), 90 * M);
});

test("K9: a step that settles to less than its ceiling gives the rest back", async () => {
  const l = rig({ [SPACE_SCOPE]: 100 * M });
  const first = await l.budget.reserve({ project: null, ceilingMicros: 60 * M });
  assert.ok(first.ok);
  assert.equal((await l.budget.reserve({ project: null, ceilingMicros: 60 * M })).ok, false);
  const over = await first.settle(20 * M, (a, p) => l.record(p, a));
  assert.equal(over, 0);
  assert.equal(l.budget.open(SPACE_SCOPE), 0);
  assert.equal((await l.budget.reserve({ project: null, ceilingMicros: 60 * M })).ok, true, "20 used + 60 fits in 100");
});

test("K9: the hold stays until the cost is written, so there is no moment the money is in neither", async () => {
  const l = rig({ [SPACE_SCOPE]: 100 * M });
  const first = await l.budget.reserve({ project: null, ceilingMicros: 90 * M });
  assert.ok(first.ok);
  const settled = first.settle(90 * M, async (a, p) => {
    await tick();
    await tick();
    l.record(p, a);
  });
  assert.equal((await l.budget.reserve({ project: null, ceilingMicros: 30 * M })).ok, false, "refused while the first cost was still being written");
  await settled;
  assert.equal(l.budget.open(SPACE_SCOPE), 0);
  assert.equal((await l.budget.reserve({ project: null, ceilingMicros: 30 * M })).ok, false, "and still refused after: the 90 is now used");
});

test("K9-1: a settle that lands between the two reads of a later step cannot admit 12 of 10", async () => {
  const spent: Record<string, number> = {};
  const gate: { open: (() => void) | null } = { open: null };
  let waitOnUsed = false;
  const source: BudgetSource = {
    limit: async () => 10,
    used: async (s) => {
      if (waitOnUsed) await new Promise<void>((r) => (gate.open = r));
      return spent[s] ?? 0;
    },
  };
  const budget = createBudget(source, createTestClock());
  const a = await budget.reserve({ project: null, ceilingMicros: 6 });
  assert.ok(a.ok);
  waitOnUsed = true;
  const b = budget.reserve({ project: null, ceilingMicros: 6 });
  while (gate.open === null) await tick();
  // A settles now: its cost reaches the ledger and its hold goes, while B is waiting for the used figure it asked for before the cost existed
  waitOnUsed = false;
  await a.settle(6, () => void (spent[SPACE_SCOPE] = 6));
  gate.open();
  const got = await b;
  assert.equal(got.ok, false, "6 spent and 6 asked against 10");
});

test("K9-2: a limit or a used figure that is not a finite number throws and leaves no hold", async () => {
  for (const [limit, used] of [[Number.NaN, 0], [undefined, 0], [10, Number.NaN], [10, undefined], [10, -1], [Number.POSITIVE_INFINITY, 0], [-5, 0]] as [unknown, unknown][]) {
    const budget = createBudget({ limit: () => limit as never, used: () => used as never }, createTestClock());
    await assert.rejects(budget.reserve({ project: null, ceilingMicros: 50 }), BudgetError, `limit ${String(limit)} used ${String(used)}`);
    assert.equal(budget.open(SPACE_SCOPE), 0);
  }
});

test("K9-3: only a ceiling of exactly 0 is free; NaN, negative, undefined and a string throw", async () => {
  const { budget } = rig({ [SPACE_SCOPE]: 10 }, { [SPACE_SCOPE]: 50 });
  for (const c of [Number.NaN, -5, undefined, "5", Number.POSITIVE_INFINITY, null] as unknown[])
    await assert.rejects(budget.reserve({ project: null, ceilingMicros: c as number }), BudgetError, String(c));
  assert.equal((await budget.reserve({ project: null, ceilingMicros: 0 })).ok, true, "0: a plan or an unpriced step");
  assert.equal(budget.open(SPACE_SCOPE), 0);
});

test("K9-4: a cost that cannot be written keeps its hold, and settling again writes it once", async () => {
  const l = rig({ [SPACE_SCOPE]: 100 * M });
  const r = await l.budget.reserve({ project: null, ceilingMicros: 60 * M });
  assert.ok(r.ok);
  let fail = true;
  const record = (a: number, p: string | null) => {
    if (fail) throw new Error("ledger write failed");
    l.record(p, a);
  };
  await assert.rejects(r.settle(50 * M, record), /ledger write failed/);
  assert.equal(l.budget.open(SPACE_SCOPE), 60 * M, "the hold is still there");
  assert.equal((await l.budget.reserve({ project: null, ceilingMicros: 60 * M })).ok, false);
  fail = false;
  assert.equal(await r.settle(50 * M, record), 0);
  assert.equal(l.spent[SPACE_SCOPE], 50 * M, "written once");
  assert.equal(l.budget.open(SPACE_SCOPE), 0);
});

test("K9-5: a hold that is never settled is charged at its ceiling when its life ends, not freed", async () => {
  const l = rig({ [SPACE_SCOPE]: 100 * M });
  const hung = await l.budget.reserve({ project: "prj_a", ceilingMicros: 100 * M, lifeMs: 99 * 3_600_000 });
  assert.ok(hung.ok);
  l.clock.advance(MAX_HOLD_MS - 1);
  assert.equal((await l.budget.reserve({ project: null, ceilingMicros: 1 })).ok, false, "still held before its life ends");
  assert.deepEqual(l.charged, []);
  l.clock.advance(2);
  const after = await l.budget.reserve({ project: null, ceilingMicros: 1 });
  assert.deepEqual(l.charged, [{ project: "prj_a", micros: 100 * M }], "charged at the ceiling to the project it was reserved under");
  assert.equal(l.budget.open(SPACE_SCOPE), 0);
  assert.equal(after.ok, false, "and the budget is spent: the hung step did not become free money");
  assert.equal(await hung.settle(30 * M, () => assert.fail("a charged hold is not written twice")), 0);
});

test("K9-5: a hold's life is the step's own timeout, never more than 30 minutes", async () => {
  const l = rig({ [SPACE_SCOPE]: 100 * M });
  const r = await l.budget.reserve({ project: null, ceilingMicros: 10 * M, lifeMs: 60_000 });
  assert.ok(r.ok);
  l.clock.advance(60_001);
  await l.budget.sweep();
  assert.equal(l.charged.length, 1);
  await assert.rejects(l.budget.reserve({ project: null, ceilingMicros: 1, lifeMs: Number.NaN }), BudgetError);
});

test("K9-5: an expired hold that cannot be charged stays held", async () => {
  const clock = createTestClock();
  const budget = createBudget({ limit: () => 10, used: () => 0, charge: () => { throw new Error("down"); } }, clock);
  assert.ok((await budget.reserve({ project: null, ceilingMicros: 10, lifeMs: 1_000 })).ok);
  clock.advance(5_000);
  await budget.sweep();
  assert.equal(budget.open(SPACE_SCOPE), 10);
  const noCharge = createBudget({ limit: () => 10, used: () => 0 }, clock);
  assert.ok((await noCharge.reserve({ project: null, ceilingMicros: 10, lifeMs: 1_000 })).ok);
  clock.advance(5_000);
  await noCharge.sweep();
  assert.equal(noCharge.open(SPACE_SCOPE), 10, "with nothing to write the charge, the hold is kept");
});

test("K9-6: record gets the real cost and the project the step was reserved under; a NaN or negative actual is taken as the ceiling", async () => {
  const l = rig({ [SPACE_SCOPE]: 100 * M });
  const seen: [number, string | null][] = [];
  const a = await l.budget.reserve({ project: "prj_a", ceilingMicros: 10 * M });
  assert.ok(a.ok);
  assert.equal(a.project, "prj_a");
  assert.equal(await a.settle(7 * M, (x, p) => void seen.push([x, p])), 0);
  const b = await l.budget.reserve({ project: null, ceilingMicros: 10 * M });
  assert.ok(b.ok);
  assert.equal(await b.settle(Number.NaN, (x, p) => void seen.push([x, p])), 0);
  const c = await l.budget.reserve({ project: null, ceilingMicros: 10 * M });
  assert.ok(c.ok);
  assert.equal(await c.settle(-3, (x, p) => void seen.push([x, p])), 0);
  assert.deepEqual(seen, [[7 * M, "prj_a"], [10 * M, null], [10 * M, null]]);
});

test("K9: a released step (no output) frees its hold, and settling after changes nothing", async () => {
  const l = rig({ [SPACE_SCOPE]: 100 * M });
  const r = await l.budget.reserve({ project: null, ceilingMicros: 100 * M });
  assert.ok(r.ok);
  r.release();
  assert.equal(l.budget.open(SPACE_SCOPE), 0);
  assert.equal(await r.settle(5 * M), 0);
  assert.equal((await l.budget.reserve({ project: null, ceilingMicros: 100 * M })).ok, true);
});

test("K9: a step with no project counts against the Space budget, and a project's step counts against both", async () => {
  const { budget } = rig({ [SPACE_SCOPE]: 100 * M, [projectScope("prj_a")]: 70 * M }, { [SPACE_SCOPE]: 50 * M });
  const orphan = await budget.reserve({ project: null, ceilingMicros: 60 * M });
  assert.equal(orphan.ok, false);
  assert.equal(orphan.ok === false && orphan.hit.scope, SPACE_SCOPE);
  assert.equal((await budget.reserve({ project: "prj_a", ceilingMicros: 40 * M })).ok, true, "40 + 50 used fits both");
  const second = await budget.reserve({ project: "prj_a", ceilingMicros: 20 * M });
  assert.equal(second.ok === false && second.hit.scope, SPACE_SCOPE, "the Space has 10 left");
});

test("K9: a project at its own budget is refused while the Space has room, and another project is not", async () => {
  const { budget } = rig({ [SPACE_SCOPE]: 1000 * M, [projectScope("prj_a")]: 10 * M }, { [projectScope("prj_a")]: 9 * M });
  const a = await budget.reserve({ project: "prj_a", ceilingMicros: 2 * M });
  assert.equal(a.ok === false && a.hit.scope, projectScope("prj_a"));
  assert.equal((await budget.reserve({ project: "prj_b", ceilingMicros: 2 * M })).ok, true);
});

test("K9: a refusal is asked for once through the source, and its words name the budget and what raising it does", async () => {
  const l = rig({ [SPACE_SCOPE]: 10 * M }, { [SPACE_SCOPE]: 9 * M });
  assert.equal((await l.budget.reserve({ project: null, ceilingMicros: 5 * M })).ok, false);
  assert.equal(l.asked.length, 1);
  assert.equal(l.asked[0]!.limit, 10 * M);
  assert.match(budgetLine(l.asked[0]!), /This Space's budget of \$10\.00 would be passed.*Raise it to go on\./);
});

test("K9: a step that costs more than its ceiling says by how much, and a source that throws leaves no hold", async () => {
  const l = rig({ [SPACE_SCOPE]: 100 * M });
  const r = await l.budget.reserve({ project: null, ceilingMicros: 10 * M });
  assert.ok(r.ok);
  assert.equal(await r.settle(14 * M, (a, p) => l.record(p, a)), 4 * M);
  const budget = createBudget({ used: () => { throw new Error("ledger down"); }, limit: () => 10 }, createTestClock());
  await assert.rejects(budget.reserve({ project: null, ceilingMicros: 5 }), /ledger down/);
  assert.equal(budget.open(SPACE_SCOPE), 0);
});

test("K9-7: a release after a settle that could not write keeps the hold, and the expiry charges the known cost", async () => {
  const l = rig({ [SPACE_SCOPE]: 100 * M });
  const r = await l.budget.reserve({ project: "prj_a", ceilingMicros: 10 * M, lifeMs: 60_000 });
  assert.ok(r.ok);
  await assert.rejects(r.settle(40 * M, () => { throw new Error("db"); }), /db/);
  r.release();
  assert.equal(l.budget.open(SPACE_SCOPE), 10 * M, "not dropped");
  l.clock.advance(60_001);
  await l.budget.sweep();
  assert.deepEqual(l.charged, [{ project: "prj_a", micros: 40 * M }], "the real cost, which is more than the ceiling");
  assert.equal(l.budget.open(SPACE_SCOPE), 0);
});

test("K9-8: a step that finishes after its hold was charged at the ceiling writes what it cost beyond it, on the same project", async () => {
  const l = rig({ [SPACE_SCOPE]: 1000 * M });
  const r = await l.budget.reserve({ project: "prj_a", ceilingMicros: 10 * M, lifeMs: 60_000 });
  assert.ok(r.ok);
  l.clock.advance(60_001);
  await l.budget.sweep();
  assert.deepEqual(l.charged, [{ project: "prj_a", micros: 10 * M }]);
  const wrote: [number, string | null][] = [];
  assert.equal(await r.settle(90 * M, (a, p) => void wrote.push([a, p])), 80 * M);
  assert.deepEqual(wrote, [[80 * M, "prj_a"]], "the overage is its own row, not the whole cost again");
  assert.equal(l.budget.open(SPACE_SCOPE), 0);
});

test("K9-8: an overage that cannot be written stays held and is written once on the retry; a step within its ceiling writes nothing more", async () => {
  const l = rig({ [SPACE_SCOPE]: 1000 * M });
  const r = await l.budget.reserve({ project: null, ceilingMicros: 10 * M, lifeMs: 60_000 });
  assert.ok(r.ok);
  l.clock.advance(60_001);
  await l.budget.sweep();
  let fail = true;
  const wrote: number[] = [];
  const record = (a: number) => { if (fail) throw new Error("db"); wrote.push(a); };
  await assert.rejects(r.settle(25 * M, record), /db/);
  assert.equal(l.budget.open(SPACE_SCOPE), 15 * M, "the overage is held while it is unwritten");
  fail = false;
  assert.equal(await r.settle(25 * M, record), 15 * M);
  assert.deepEqual(wrote, [15 * M]);
  assert.equal(l.budget.open(SPACE_SCOPE), 0);
  const within = await l.budget.reserve({ project: null, ceilingMicros: 10 * M, lifeMs: 60_000 });
  assert.ok(within.ok);
  l.clock.advance(60_001);
  await l.budget.sweep();
  const none: number[] = [];
  assert.equal(await within.settle(4 * M, (a) => void none.push(a)), 0);
  assert.deepEqual(none, []);
});

test("K9-9: an undefined or empty project throws; the Space is an explicit null", async () => {
  const { budget } = rig({ [SPACE_SCOPE]: 100 * M, [projectScope("undefined")]: null });
  for (const p of [undefined, "", 5, {}] as unknown[]) await assert.rejects(budget.reserve({ project: p as never, ceilingMicros: 1 }), BudgetError, String(p));
  assert.equal((await budget.reserve({ project: null, ceilingMicros: 1 })).ok, true);
  assert.equal(budget.open(SPACE_SCOPE), 1);
});
