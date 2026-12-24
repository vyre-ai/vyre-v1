// The one card that asks a goal's owner for more budget: it offers enough for the step that was refused, a pause makes the same card, and a No is kept until the budget changes.
import test from "node:test";
import assert from "node:assert/strict";
import { onCleared } from "../handlers/events.ts";
import { raiseFromCard } from "../handlers/caps.ts";
import { getGoal } from "../projections.ts";
import { LEAD, OWNER, host, labGoal, world } from "../fixtures/world.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const pressed = { movedBy: { id: OWNER, kind: "person" } };
const start = async (budget: Any = { spendMicros: 50_000 }): Promise<{ w: Any; id: string; threadId: string }> => {
  const w: Any = world({ count: 10 });
  const { goal } = await w.call("goals.create", labGoal({ projectId: "prj_lab8", budget }));
  return { w, id: goal.id, threadId: goal.threadId };
};
const ask = async (w: Any, goalId: string, more: Any = {}): Promise<string> =>
  (await w.call("goals.budget_card", { goalId, limitMicros: 50_000, usedMicros: 10_000, ...more }, host)).taskId;
const budgetCards = (w: Any): Any[] => [...w.state.tasks.values()].filter((t: Any) => /^Budget used/.test(t.title));

test("a step that needs more than double the budget is offered enough to run, and the card says why", async () => {
  const { w, id } = await start();
  // 0.01 of 0.05 is used and the step may cost 0.173: it is 0.133 short
  const card = await ask(w, id, { stepMicros: 173_000, shortMicros: 133_000 });
  const to = getGoal(w.db, id)!.pendingRaise!.toMicros;
  assert.ok(to >= 50_000 + 133_000, "the refused step fits");
  assert.equal(to % 10_000, 0, "whole cents: the amount on the card is the amount it raises to");
  const said = String(w.state.tasks.get(card).summary);
  assert.match(said, /has used \$0\.01 of the \$0\.05 set for this goal, and the next step may cost up to \$0\.18\./);
  assert.ok(said.includes(`Raise it to $${(to / 1e6).toFixed(2)}?`), said);
  await w.task("task.completed", card, pressed);
  assert.equal(getGoal(w.db, id)!.budget.spendMicros, to);
});

test("an open card that is too small for the next step is replaced; one that is enough stays", async () => {
  const { w, id } = await start();
  const small = await ask(w, id, { stepMicros: 45_000, shortMicros: 5_000 });
  assert.equal(await ask(w, id, { stepMicros: 46_000, shortMicros: 6_000 }), small);
  const big = await ask(w, id, { stepMicros: 300_000, shortMicros: 260_000 });
  assert.notEqual(big, small);
  assert.equal(w.state.tasks.get(small).state, "canceled");
  // the old card's end reaches the goal late: it is no answer to the new one
  await w.task("task.withdrawn", small);
  await w.task("task.completed", big, pressed);
  assert.ok(getGoal(w.db, id)!.budget.spendMicros! >= 310_000);
});

test("a goal its budget paused makes the same card: pressing Done raises the budget and the goal goes on", async () => {
  const { w, id, threadId } = await start({ spendMicros: 1_000_000 });
  await w.turn("turn.completed", { turnId: "trn_1", threadId, agentId: LEAD, costMicros: 2_500_000 });
  assert.equal(getGoal(w.db, id)!.status, "paused");
  const [card] = budgetCards(w);
  assert.match(card.summary, /The goal is paused\. Raise the budget to \$3\.50\?/);
  assert.deepEqual(card.actions.map((a: Any) => [a.key, a.label]), [["resolved", "Raise to $3.50"], ["cannot", "Not now"]], "the button says what it does");
  assert.doesNotMatch(card.summary, /Done/, "no button is called Done");
  assert.equal(card.workingNotes["goal.raise_to"], "3500000", "the tasks module lets only the owner press it");
  await w.task("task.completed", card.id, pressed);
  const g = getGoal(w.db, id)!;
  assert.equal(g.budget.spendMicros, 3_500_000);
  assert.notEqual(g.status, "paused");
});

test("a goal that used up its turns is not offered money, which would not help", async () => {
  const { w, id, threadId } = await start({ spendMicros: 1_000_000, turns: 1 });
  await w.turn("turn.completed", { turnId: "trn_1", threadId, agentId: LEAD, costMicros: 1_000 });
  const [card] = budgetCards(w);
  assert.match(card.summary, /Raise the budget to go on, or stop it\./);
  assert.equal(card.actions, undefined);
  assert.equal(getGoal(w.db, id)!.pendingRaise, undefined);
});

test("after a No the owner is not asked again at the same budget; a changed budget asks anew", async () => {
  const { w, id } = await start();
  const card = await ask(w, id);
  await w.task("task.transitioned", card, { to: "canceled", ...pressed });
  assert.equal(getGoal(w.db, id)!.budgetTaskId, undefined, "the closed card is no longer the goal's open one");
  await ask(w, id);
  await ask(w, id, { stepMicros: 900_000, shortMicros: 860_000 });
  assert.equal(budgetCards(w).length, 1);
  // a late press on the refused card raises nothing
  await w.task("task.completed", card, pressed);
  assert.equal(getGoal(w.db, id)!.budget.spendMicros, 50_000);
  await w.call("goals.update", { goalId: id, budget: { spendMicros: 60_000 } });
  await ask(w, id, { limitMicros: 60_000 });
  assert.equal(budgetCards(w).length, 2);
});

test("a budget changed on the goal's page takes the open card away, since it can no longer raise anything", async () => {
  const { w, id } = await start();
  const card = await ask(w, id);
  await w.call("goals.update", { goalId: id, budget: { spendMicros: 80_000 } });
  assert.equal(w.state.tasks.get(card).state, "canceled");
  const g = getGoal(w.db, id)!;
  assert.deepEqual([g.budgetTaskId, g.pendingRaise], [undefined, undefined]);
});

const blocked = async (w: Any, threadId: string, turnId = "trn_b", code = "engine.goal_budget"): Promise<void> => {
  const { payload } = w.woken().at(-1)!;
  await w.call("goals.wake_claim", { goalId: payload.goalId, wakeId: payload.wakeId, attempt: payload.attempt }, host);
  await w.turn("turn.failed", { turnId, threadId, agentId: LEAD, code });
};
const held = (w: Any): number => w.db.all("SELECT id FROM goals_wake WHERE state = 'waiting'").length;
const unblocks = (w: Any): Any[] => [...w.state.tasks.values()].filter((t: Any) => t.kind === "unblock" && !/^Budget used/.test(t.title));

test("a check-in the budget stopped waits, makes no second card, and is asked again when the owner presses Done", async () => {
  const { w, id, threadId } = await start();
  const card = await ask(w, id);
  await blocked(w, threadId);
  await w.sweep();
  assert.equal(held(w), 1);
  assert.deepEqual([budgetCards(w).length, unblocks(w).length], [1, 0]);
  const woken = w.woken().length;
  await w.budget("goal.updated", { goalId: id, fields: ["title"] });
  assert.equal(held(w), 1, "another change is no answer");
  await w.task("task.completed", card, pressed);
  await w.budget("goal.updated", { goalId: id, fields: ["budget"] });
  await w.budget("goal.updated", { goalId: id, fields: ["budget"] });
  assert.equal(held(w), 0);
  assert.equal(w.woken().length, woken + 1, "asked once, though the raise was told twice");
});

test("a No keeps the check-in waiting and asks nobody again", async () => {
  const { w, id, threadId } = await start();
  const card = await ask(w, id);
  await blocked(w, threadId);
  await w.task("task.transitioned", card, { to: "canceled", ...pressed });
  await w.sweep();
  assert.equal(held(w), 1);
  assert.equal(unblocks(w).length, 0);
});

test("a check-in stopped by the budget of another goal in the project goes on when that one is raised, and not for a goal elsewhere", async () => {
  const w: Any = world({ count: 10 });
  const other = (await w.call("goals.create", labGoal({ projectId: "prj_lab8", budget: { spendMicros: 50_000 } }))).goal;
  const away = (await w.call("goals.create", labGoal({ projectId: "prj_else", budget: { spendMicros: 50_000 } }))).goal;
  const { goal } = await w.call("goals.create", labGoal({ projectId: "prj_lab8" }));
  await blocked(w, goal.threadId);
  await w.budget("goal.updated", { goalId: away.id, fields: ["budget"] });
  assert.equal(held(w), 1);
  await w.budget("goal.ended", { goalId: other.id, outcome: "done" });
  assert.equal(held(w), 0);
});

test("a check-in the budget stopped is not asked again by a saved sign-in or by an answer in another chat, only by one in the goal's own chat", async () => {
  const { w, threadId } = await start();
  await blocked(w, threadId);
  const says = (name: string, payload: Any): Promise<string[]> => onCleared(w.ctx(host), { name, payload } as Any);
  await says("vault.item_created", { itemId: "vit_1", kind: "api_key" });
  assert.equal(held(w), 1, "a sign-in is no money");
  await says("turn.completed", { turnId: "trn_c", threadId: "thr_elsewhere", agentId: LEAD });
  assert.equal(held(w), 1, "another chat has another budget");
  await says("turn.completed", { turnId: "trn_d", threadId, agentId: LEAD });
  assert.equal(held(w), 0);
});

test("after a No the owner may open the card again: Done raises the budget, and somebody else closing it leaves the No as it was", async () => {
  const { w, id } = await start();
  const card = await ask(w, id);
  const to = getGoal(w.db, id)!.pendingRaise!.toMicros;
  await w.task("task.transitioned", card, { to: "canceled", ...pressed });
  await w.task("task.transitioned", card, { to: "todo", ...pressed });
  await w.task("task.transitioned", card, { to: "canceled", movedBy: { id: LEAD, kind: "agent", actingFor: OWNER } });
  assert.equal(getGoal(w.db, id)!.pendingRaise?.no, true, "the No is kept");
  assert.notEqual(getGoal(w.db, id)!.budget.spendMicros, to);
  await w.task("task.transitioned", card, { to: "todo", ...pressed });
  assert.equal(await ask(w, id), card, "no second card while this one is open");
  await w.task("task.completed", card, pressed);
  await w.task("task.completed", card, pressed);
  assert.equal(getGoal(w.db, id)!.budget.spendMicros, to, "raised once, to what the card says");
  assert.equal(getGoal(w.db, id)!.pendingRaise, undefined);
});

test("refused steps that ask at the same moment all get the one open card, and a smaller ask does not replace a card that is enough", async () => {
  const { w, id } = await start();
  const cards = await Promise.all([
    ask(w, id, { stepMicros: 300_000, shortMicros: 260_000 }),
    ask(w, id, { stepMicros: 300_000, shortMicros: 260_000 }),
    ask(w, id, { stepMicros: 45_000, shortMicros: 5_000 }),
  ]);
  const open = budgetCards(w).filter((t: Any) => t.state !== "canceled");
  assert.equal(open.length, 1);
  assert.deepEqual(cards, [open[0].id, open[0].id, open[0].id], "nobody is sent to a card that was taken away");
  assert.ok(getGoal(w.db, id)!.pendingRaise!.toMicros >= 310_000, "enough for the largest step");
});

for (const [what, change] of [
  ["its budget changes", (w: Any, goalId: string) => w.call("goals.update", { goalId, budget: { spendMicros: 80_000 } })],
  ["it ends", (w: Any, goalId: string) => w.call("goals.stop", { goalId })],
] as const)
  test(`when ${what} while the card is being made, no card stays behind`, async () => {
    let meanwhile: (() => Promise<unknown>) | undefined;
    const w: Any = world({
      count: 10,
      fakes: {
        "agents.get": async (i) => {
          const run = meanwhile;
          meanwhile = undefined;
          await run?.();
          return { agent: { agentId: i["agentId"], name: "Mira", runtime: "inside" } };
        },
      },
    });
    const { goal } = await w.call("goals.create", labGoal({ projectId: "prj_lab8", budget: { spendMicros: 50_000 } }));
    meanwhile = () => change(w, goal.id);
    await ask(w, goal.id);
    assert.equal(meanwhile, undefined, "it happened while the card was being made");
    assert.deepEqual(budgetCards(w).map((t: Any) => t.state), ["canceled"]);
    const g = getGoal(w.db, goal.id)!;
    assert.deepEqual([g.budgetTaskId, g.pendingRaise], [undefined, undefined]);
  });

test("Done on another card of the goal raises no money: the one that says its turns are used, after a No to more money", async () => {
  const { w, id, threadId } = await start({ spendMicros: 1_000_000, turns: 1 });
  const money = await ask(w, id, { limitMicros: 1_000_000 });
  await w.task("task.transitioned", money, { to: "canceled", ...pressed });
  await w.turn("turn.completed", { turnId: "trn_1", threadId, agentId: LEAD, costMicros: 1_000 });
  const turns = getGoal(w.db, id)!.budgetTaskId;
  assert.ok(turns && turns !== money);
  await w.task("task.completed", turns, pressed);
  assert.equal(getGoal(w.db, id)!.budget.spendMicros, 1_000_000);
});

test("a raise counts only while the budget is what it was when the card was made", async () => {
  const { w, id } = await start();
  const card = await ask(w, id);
  const g = getGoal(w.db, id)!;
  g.budget = { spendMicros: 60_000 };
  await raiseFromCard(w.ctx(host), g, card);
  assert.equal(g.budget.spendMicros, 60_000);
  assert.equal(w.named("goal.updated").length, 0, "nobody is told of a raise");
});

test("a goal that gets a new owner drops the old owner's card, and their press raises nothing", async () => {
  const { w, id } = await start();
  const card = await ask(w, id);
  await w.call("goals.update", { goalId: id, owner: "usr_new" });
  assert.equal(w.state.tasks.get(card).state, "canceled");
  const g = getGoal(w.db, id)!;
  assert.deepEqual([g.owner, g.budgetTaskId, g.pendingRaise], ["usr_new", undefined, undefined]);
  await w.task("task.completed", card, pressed);
  assert.equal(getGoal(w.db, id)!.budget.spendMicros, 50_000);
  assert.notEqual(await ask(w, id), card, "the new owner is asked with a card of their own");
});

test("an old card that is opened again closes by itself and says why, so its Done never does nothing; a goal that ended closes it too", async () => {
  const { w, id } = await start();
  const reopen = async (card: string): Promise<Any> => {
    w.state.tasks.get(card).state = "todo";
    await w.task("task.transitioned", card, { to: "todo", ...pressed });
    return w.state.tasks.get(card).state;
  };
  const last = (): Any => w.state.calls.filter((c: Any) => c.cap === "tasks.withdraw").at(-1).input;
  const old = await ask(w, id);
  await w.task("task.transitioned", old, { to: "canceled", ...pressed });
  assert.equal(await reopen(old), "todo", "nothing changed since the No: the card still counts");
  await w.task("task.transitioned", old, { to: "canceled", ...pressed });
  await w.call("goals.update", { goalId: id, budget: { spendMicros: 60_000 } });
  const now = await ask(w, id, { limitMicros: 60_000 });
  assert.equal(await reopen(old), "canceled");
  assert.deepEqual(last(), { taskId: old, note: "The goal has moved on since this was asked, so Done would change nothing. Change the budget on the goal's page." });
  assert.equal(getGoal(w.db, id)!.budgetTaskId, now, "the card that counts is left alone");
  assert.equal(await reopen(now), "todo");
  await w.task("task.transitioned", now, { to: "canceled", ...pressed });
  await w.call("goals.stop", { goalId: id });
  assert.equal(await reopen(now), "canceled");
});

test("a check-in that waits for its turn at the budget is asked again within a minute, however often, and the owner hears nothing", async () => {
  const { w, id, threadId } = await start();
  const status = getGoal(w.db, id)!.status;
  for (let i = 0; i < 6; i++) {
    const sent = w.woken().length;
    await blocked(w, threadId, `trn_busy${i}`, "engine.goal_budget_busy");
    assert.equal(held(w), 0, "it is not put aside until a person acts");
    assert.equal(w.woken().length, sent, "not in a tight loop");
    w.tick(60_000);
    await w.sweep();
    assert.equal(w.woken().length, sent + 1);
  }
  assert.deepEqual([budgetCards(w).length, unblocks(w).length], [0, 0]);
  assert.equal(getGoal(w.db, id)!.status, status);
  const said = w.db.all("SELECT text FROM goals_activity WHERE goal_id = ? AND text LIKE '%its turn%'", id);
  assert.equal(said.length, 1, "the goal's page says it once");
});

const claimLast = async (w: Any): Promise<void> => {
  const { goalId, wakeId, attempt } = w.woken().at(-1).payload;
  await w.call("goals.wake_claim", { goalId, wakeId, attempt }, host);
};

test("a budget that runs out during a check-in: the raise wakes the lead at once, with every reason it had", async () => {
  const { w, id, threadId } = await start({ spendMicros: 1_000_000 });
  await claimLast(w);
  await w.turn("turn.completed", { turnId: "trn_1", threadId, agentId: LEAD, costMicros: 2_500_000 });
  assert.equal(getGoal(w.db, id)!.status, "paused");
  const before = w.woken().length;
  await w.sweep();
  assert.equal(w.woken().length, before, "a paused goal wakes nobody");
  await w.task("task.completed", budgetCards(w)[0].id, pressed);
  assert.equal(w.woken().length, before + 1, "the lead is woken by the raise, not three quarters of an hour later");
  const reasons = w.woken().at(-1).payload.reason.split(",");
  assert.ok(reasons.includes("start") && reasons.includes("budget_raised"), reasons.join());
});

test("a check-in that ran until the budget was used clears what held the goal before: the old cause is not told again", async () => {
  const { w, id, threadId } = await start({ spendMicros: 1_000_000 });
  await claimLast(w);
  await w.turn("turn.failed", { turnId: "trn_1", threadId, agentId: LEAD, code: "engine.license" });
  assert.equal(held(w), 1);
  await onCleared(w.ctx(host), { name: "turn.completed", payload: { turnId: "trn_2", threadId, agentId: LEAD } } as Any);
  await claimLast(w);
  await w.turn("turn.completed", { turnId: "trn_3", threadId, agentId: LEAD, costMicros: 2_500_000 });
  assert.equal(getGoal(w.db, id)!.status, "paused");
  assert.equal(w.db.all("SELECT goal_id FROM goals_block").length, 0);
  assert.ok(unblocks(w).every((t: Any) => t.state === "canceled"), "the owner is not asked about it any more");
});

test("a raise asks a check-in held back by an older cause again at once", async () => {
  const { w, id, threadId } = await start({ spendMicros: 1_000_000 });
  await claimLast(w);
  await w.turn("turn.failed", { turnId: "trn_1", threadId, agentId: LEAD, code: "engine.license" });
  assert.equal(held(w), 1);
  // the owner talks with the lead: that answer uses up the budget while the check-in is held
  await w.turn("turn.completed", { turnId: "trn_2", threadId, agentId: LEAD, costMicros: 2_500_000 });
  assert.equal(getGoal(w.db, id)!.status, "paused");
  const before = w.woken().length;
  await w.task("task.completed", budgetCards(w)[0].id, pressed);
  assert.equal(held(w), 0);
  assert.equal(w.woken().length, before + 1);
});

test("a goal that goes on after a pause asks a held check-in again, once: still in the way, it is held again", async () => {
  const { w, id, threadId } = await start({ spendMicros: 1_000_000 });
  await claimLast(w);
  await w.turn("turn.failed", { turnId: "trn_1", threadId, agentId: LEAD, code: "engine.license" });
  await w.call("goals.pause", { goalId: id });
  const before = w.woken().length;
  await w.call("goals.resume", { goalId: id });
  assert.equal(w.woken().length, before + 1);
  await claimLast(w);
  await w.turn("turn.failed", { turnId: "trn_2", threadId, agentId: LEAD, code: "engine.license" });
  await w.sweep();
  assert.equal(held(w), 1);
  assert.equal(w.woken().length, before + 1, "not asked in a loop");
  assert.equal(unblocks(w).length, 1, "and the owner is told once");
});

/** The held check-in is asked again (the owner said go on) and fails once more. */
const failsAgain = async (w: Any, threadId: string, turnId: string, code: string): Promise<void> => {
  await w.sweep();
  await blocked(w, threadId, turnId, code);
};
const open = (w: Any): Any[] => unblocks(w).filter((t: Any) => !["done", "canceled"].includes(t.state));

test("when a held check-in fails for another reason, the card of the first reason is taken back and the owner reads the true one", async () => {
  const { w, id, threadId } = await start();
  await blocked(w, threadId, "trn_1", "engine.license");
  const [first] = open(w);
  assert.match(first.title, /^License ended/);
  await w.call("goals.pause", { goalId: id });
  await w.call("goals.resume", { goalId: id });
  assert.equal(open(w)[0].id, first.id, "nothing is known yet: the card stays while the check-in is asked again");
  await failsAgain(w, threadId, "trn_2", "engine.no_account");
  assert.equal(w.state.tasks.get(first.id).state, "canceled");
  assert.equal(open(w).length, 1);
  assert.doesNotMatch(open(w)[0].title, /License/);
  // and back again: a new card, never the one that was taken back
  await w.call("goals.pause", { goalId: id });
  await w.call("goals.resume", { goalId: id });
  await failsAgain(w, threadId, "trn_3", "engine.license");
  assert.equal(open(w).length, 1);
  assert.match(open(w)[0].title, /^License ended/);
  assert.notEqual(open(w)[0].id, first.id);
});

test("an owner who pressed Done is asked again when the same trouble is still there", async () => {
  const { w, threadId } = await start();
  await blocked(w, threadId, "trn_1", "engine.license");
  const [first] = open(w);
  w.state.tasks.get(first.id).state = "done";
  await w.task("task.completed", first.id, pressed);
  assert.equal(open(w).length, 0, "nobody is asked while the check-in is on its way");
  await w.sweep();
  assert.equal(open(w).length, 0, "nor by the clock, before the check-in has failed again");
  await failsAgain(w, threadId, "trn_2", "engine.license");
  assert.equal(open(w).length, 1);
  assert.notEqual(open(w)[0].id, first.id);
});
