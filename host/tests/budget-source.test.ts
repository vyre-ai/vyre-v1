// The host's budget ledger: the project's limit is its open goals' budget and its spend counts from the oldest of them (a goal's budget is for its whole life), the Space's is the engine's monthly cap, a project's ask
// is a card for the goal's owner naming the goal, a Space ask is the engine's card, and any figure it cannot read refuses the step.
import test from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../../kernel/src/clock/index.ts";
import { createStepBudget } from "../src/daemon/step-budget.ts";
import { createHostBudgetSource, HELD_LINE } from "../src/daemon/budget-source.ts";
import { budgetLine } from "../../kernel/src/door/budget.ts";

const M = 1_000_000;
type G = { id: string; status: string; spendMicros?: number; createdAt?: number; owner?: string; lead?: string; title?: string };

function world(opts: { goals?: G[]; spaceLimit?: number | null; used?: Record<string, number>; limitThrows?: boolean; cardFails?: number }) {
  const calls: [string, Record<string, unknown>][] = [];
  const logged: [string, Record<string, unknown> | undefined][] = [];
  const used = { ...(opts.used ?? {}) };
  const call = async (cap: string, input: unknown): Promise<unknown> => {
    const i = input as Record<string, unknown>;
    calls.push([cap, i]);
    switch (cap) {
      case "engine.spend.used":
        return { micros: used[i["scope"] as string] ?? 0 };
      case "engine.spend.limit":
        if (opts.limitThrows) throw new Error("the setting cannot be read");
        return { micros: opts.spaceLimit ?? null };
      case "goals.project_budgets":
        return { goals: (opts.goals ?? []).filter((g) => g.status !== "done" && g.spendMicros !== undefined).map((g) => ({ goalId: g.id, budgetMicros: g.spendMicros, startedAt: g.createdAt ?? 1_000 })) };
      case "goals.get": {
        const g = (opts.goals ?? []).find((x) => x.id === i["goalId"])!;
        return { goal: { id: g.id, title: g.title ?? "Ship it", owner: g.owner ?? "usr_dana", leadAgentId: g.lead ?? "agt_mira", createdAt: g.createdAt ?? 1_000, budget: g.spendMicros === undefined ? {} : { spendMicros: g.spendMicros } } };
      }
      case "goals.budget_card":
        if ((opts.cardFails ?? 0) > 0) {
          opts.cardFails!--;
          throw new Error("The budget card could not be made.");
        }
        return { taskId: "tsk_card" };
      case "agents.get":
        return { agent: { name: "Mira" } };
      default:
        return {};
    }
  };
  const clock = createTestClock();
  const source = createHostBudgetSource({ call, now: () => clock.now(), log: (msg, attrs) => logged.push([msg, attrs]) });
  return { source, calls, used, clock, logged };
}

test("a project's limit is the budget of its open goals; a goal with none, and a closed one, do not count; no budget at all is null", async () => {
  const w = world({ goals: [{ id: "gol_a", status: "active", spendMicros: 50_000 }, { id: "gol_b", status: "active" }, { id: "gol_c", status: "done", spendMicros: 9 * M }] });
  assert.equal(await w.source.limit("project:prj_a"), 50_000);
  assert.equal(await world({ goals: [{ id: "gol_b", status: "active" }] }).source.limit("project:prj_a"), null);
  assert.equal(await world({ goals: [{ id: "gol_a", status: "active", spendMicros: 3 * M }, { id: "gol_b", status: "paused", spendMicros: 4 * M }] }).source.limit("project:prj_a"), 7 * M);
});

test("W-3: a project's spend counts from the oldest open goal that has a budget, not from the calendar month", async () => {
  const w = world({
    goals: [{ id: "gol_new", status: "active", spendMicros: 3 * M, createdAt: 9_000 }, { id: "gol_old", status: "active", spendMicros: 4 * M, createdAt: 2_000 }, { id: "gol_closed", status: "done", spendMicros: 1 * M, createdAt: 100 }],
    used: { "project:prj_a": 12_345 },
  });
  assert.equal(await w.source.used("project:prj_a"), 12_345);
  const q = w.calls.find((c) => c[0] === "engine.spend.used")!;
  assert.deepEqual(q[1], { scope: "project:prj_a", atMs: w.clock.now(), fromMs: 2_000 });
});

test("the Space's limit and used figures come from the engine for the month of now, with no fromMs", async () => {
  const w = world({ spaceLimit: 100 * M, used: { space: 12 * M } });
  assert.equal(await w.source.limit("space"), 100 * M);
  assert.equal(await w.source.used("space"), 12 * M);
  assert.deepEqual(w.calls[1]![1], { scope: "space", atMs: w.clock.now() });
  assert.equal(await world({ spaceLimit: null }).source.limit("space"), null);
});

test("a goal budget of $0.05 stops the next step with the plain line, and the ask is the goal's own card, asked for at every refused step (the goal keeps it to one)", async () => {
  const w = world({ goals: [{ id: "gol_a", status: "active", spendMicros: 50_000 }], used: { "project:prj_a": 40_000, space: 40_000 } });
  const sb = createStepBudget({ clock: w.clock, source: w.source, projectOfThread: (t) => (t === "thr_1" ? "prj_a" : null) });
  const step = await sb.reserve({ thread: "thr_1", asker: "usr_dana", ceilingMicros: 20_000 });
  assert.equal(step.ok, false);
  assert.match(step.ok === false ? budgetLine(step.hit) : "", /This project's budget of \$0\.05 would be passed/);
  const cards = w.calls.filter((c) => c[0] === "goals.budget_card");
  assert.equal(cards.length, 1);
  assert.deepEqual(cards[0]![1], { goalId: "gol_a", limitMicros: 50_000, usedMicros: 40_000, stepMicros: 20_000, shortMicros: 10_000 });
  assert.equal(w.calls.filter((c) => c[0] === "engine.spend.ask_raise").length, 0, "a project's raise is the goal's, not the engine's card");
  await sb.reserve({ thread: "thr_1", asker: "usr_dana", ceilingMicros: 20_000 });
  assert.equal(w.calls.filter((c) => c[0] === "goals.budget_card").length, 2, "a later step may need more than the open card offers");
  assert.equal((await sb.reserve({ thread: "thr_1", asker: "usr_dana", ceilingMicros: 5_000 })).ok, true, "what fits still runs");
});

test("a card that cannot be made does not hide that the budget is reached: the step is refused with the budget line, it is logged, and the next refusal asks again", async () => {
  const w = world({ goals: [{ id: "gol_a", status: "active", spendMicros: 50_000 }], used: { "project:prj_a": 50_000, space: 50_000 }, cardFails: 1 });
  const sb = createStepBudget({ clock: w.clock, source: w.source, projectOfThread: () => "prj_a" });
  const cards = () => w.calls.filter((c) => c[0] === "goals.budget_card").length;
  for (const want of [1, 2, 3]) {
    const step = await sb.reserve({ thread: "thr_1", asker: "usr_dana", ceilingMicros: 20_000 });
    assert.match(step.ok === false ? budgetLine(step.hit) : "", /This project's budget of \$0\.05 would be passed/);
    assert.equal(cards(), want, "every refusal asks: the goal keeps it to one card");
  }
  assert.equal(w.logged.length, 1);
  assert.match(JSON.stringify(w.logged[0]), /could not be made/);
});

test("the Space's ask stays on the engine's card and carries the thread of the refused step", async () => {
  const w = world({ spaceLimit: 10_000, used: { space: 10_000 } });
  const sb = createStepBudget({ clock: w.clock, source: w.source, projectOfThread: () => null });
  assert.equal((await sb.reserve({ thread: "thr_9", ceilingMicros: 5_000 })).ok, false);
  const ask = w.calls.find((c) => c[0] === "engine.spend.ask_raise")!;
  assert.deepEqual(ask[1], { scope: "space", limit: 10_000, used: 10_000, threadId: "thr_9" });
  assert.equal(w.calls.filter((c) => c[0] === "goals.budget_card").length, 0);
});

test("a hold that ran out is charged through the engine on its project and chat", async () => {
  const w = world({ goals: [{ id: "gol_a", status: "active", spendMicros: 50_000 }] });
  await w.source.charge!({ project: "prj_a", micros: 30_000, ref: "thr_1" });
  assert.deepEqual(w.calls[0], ["engine.spend.charge", { projectId: "prj_a", micros: 30_000, threadId: "thr_1" }]);
});

test("a figure that is not a number, or a Space limit that cannot be read, is not guessed: the budget refuses the step", async () => {
  const bad = createHostBudgetSource({ call: async () => ({}), now: () => 0 });
  const sb = createStepBudget({ clock: createTestClock(), source: bad, projectOfThread: () => null });
  await assert.rejects(sb.reserve({ thread: undefined, ceilingMicros: 5 }), /no figure|not a number/);
  const w = world({ limitThrows: true });
  const s2 = createStepBudget({ clock: w.clock, source: w.source, projectOfThread: () => null });
  await assert.rejects(s2.reserve({ thread: undefined, ceilingMicros: 5 }), /cannot be read/);
});

test("the project's goal budgets are read by the server, so a goal the asker may not open still counts; a reply that cannot be read refuses the step", async () => {
  const w = world({ goals: [{ id: "gol_a", status: "active", spendMicros: 50_000 }] });
  assert.equal(await w.source.limit("project:prj_a"), 50_000, "no asker is needed to count the budget");
  const unreadable = createHostBudgetSource({ call: async () => ({}), now: () => 0 });
  await assert.rejects(async () => unreadable.limit("project:prj_a"), /could not be read/);
  const badRow = createHostBudgetSource({ call: async () => ({ goals: [{ goalId: "gol_x", budgetMicros: "50", startedAt: 1 }] }), now: () => 0 });
  await assert.rejects(async () => badRow.limit("project:prj_a"), /could not be read/);
  const none = createHostBudgetSource({ call: async () => ({ goals: [] }), now: () => 0 });
  assert.equal(await none.limit("project:prj_a"), null, "a project whose goal budgets were read and none has one has no cap");
  await assert.rejects(async () => none.used("project:prj_a"), /no spend to count|no goal with a budget/);
});

test("a goal's ask says what the step may cost and how much is missing, held money counted", async () => {
  const w = world({ goals: [{ id: "gol_a", status: "active", spendMicros: 50_000 }], used: { "project:prj_a": 10_000 } });
  await w.source.asked!({ scope: "project:prj_a", used: 10_000, reserved: 5_000, ceiling: 173_000, limit: 50_000 });
  assert.deepEqual(w.calls.at(-1), ["goals.budget_card", { goalId: "gol_a", limitMicros: 50_000, usedMicros: 10_000, stepMicros: 173_000, shortMicros: 138_000 }]);
});

test("a card that could not be made leaves the refusal as it is, and the next refused step asks again", async () => {
  for (const scope of ["project:prj_a", "space"]) {
    let asks = 0;
    const source = createHostBudgetSource({
      now: () => 0,
      call: async (cap) => {
        if (cap === "goals.project_budgets") return { goals: [{ goalId: "gol_a", budgetMicros: 50_000, startedAt: 1 }] };
        asks += 1;
        throw new Error("not now");
      },
    });
    const hit = { scope, used: 50_000, reserved: 0, ceiling: 5_000, limit: 50_000 };
    await source.asked!(hit);
    await source.asked!(hit);
    assert.equal(asks, 2, scope);
  }
});

test("while running steps hold the room, a refused step asks nobody for money; once it is really used, the owner is asked", async () => {
  const w = world({ goals: [{ id: "gol_a", status: "active", spendMicros: 50_000 }], used: { "project:prj_a": 0, space: 0 } });
  const sb = createStepBudget({ clock: w.clock, source: w.source, projectOfThread: () => "prj_a" });
  const cards = () => w.calls.filter((c) => c[0] === "goals.budget_card").length;
  const first = await sb.reserve({ thread: "thr_1", asker: "usr_dana", ceilingMicros: 30_000 });
  assert.equal(first.ok, true);
  assert.equal((await sb.reserve({ thread: "thr_2", asker: "usr_dana", ceilingMicros: 30_000 })).ok, false);
  assert.equal(cards(), 0);
  w.used["project:prj_a"] = 30_000;
  if (first.ok) await first.settle(30_000);
  assert.equal((await sb.reserve({ thread: "thr_2", asker: "usr_dana", ceilingMicros: 30_000 })).ok, false);
  assert.equal(cards(), 1);
});

test("a Space limit that only running steps hold asks nobody for money, and the refused step says to wait; used up for real, it is asked about", async () => {
  const asks: string[] = [];
  const source = createHostBudgetSource({ now: () => 0, call: async (cap) => (asks.push(cap), {}) });
  const held = { used: 10, reserved: 60, ceiling: 40, limit: 50 };
  await source.asked!({ ...held, scope: "project:prj_a" });
  assert.equal(await source.asked!({ ...held, scope: "space" }), HELD_LINE);
  assert.deepEqual(asks, []);
  await source.asked!({ ...held, used: 11, scope: "space" });
  assert.deepEqual(asks, ["engine.spend.ask_raise"]);
});
