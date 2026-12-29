// The one card that asks a goal's owner for more budget. Two things make it: the budget door refused a step (budgetCard), and the goal used up what it had and is paused (spend).
// The amount it offers is always enough to go on, it is kept on the goal (g.pendingRaise) and never read from the card, and the owner's No is kept until the budget changes.
import { spentOf, allGoals, ENDED, LIVE, addTask, afterQuiet, emit, ensure, getGoal, isSystem, money, note, raise, saveGoal, setStatus } from "../projections.ts";
import type { Goal, GoalsCtx } from "../projections.ts";
import { together } from "../../../lib/together.ts";
import { budgetCardMade, closeRetired, oweBudgetCard, owesBudgetCard, retire } from "./cards.ts";
import { quietFor } from "./quiet.ts";
import { budgetLine, goalTask, post, syncGrants, tryCall } from "./life.ts";
import { TERMS } from "../../../lib/words/terms.ts";

const NEWER = "A new card asks for enough to go on.";
const CENT = 10_000;
const wholeCents = (micros: number): number => Math.ceil(micros / CENT) * CENT;
const withdraw = (ctx: GoalsCtx, taskId: string, why: string): Promise<unknown> => tryCall(ctx, "tasks.withdraw", { taskId, note: why });

/** What the card offers: twice the budget, or more when the refused step or the money already spent needs more. */
const offerOf = (g: Goal, budget: number, short: number, step: number): number =>
  wholeCents(Math.max(budget * 2, budget + short + step, budget + spentOf(g)));

/** The card that already answers this ask: the owner's No at this budget, or an open card that offers enough. */
function standing(g: Goal, needMicros: number): string | undefined {
  const p = g.pendingRaise;
  if (!p || p.fromMicros !== (g.budget.spendMicros ?? 0)) return undefined;
  if (p.no) return p.cardTaskId;
  return p.cardTaskId === g.budgetTaskId && p.toMicros >= needMicros && p.toMicros > spentOf(g) ? p.cardTaskId : undefined;
}

/** Make the card's task. With no amount it only says the budget is used. */
async function makeCard(ctx: GoalsCtx, g: Goal, summary: string, key: string, toMicros?: number): Promise<string | undefined> {
  const r = await goalTask(ctx, g, {
    kind: "unblock",
    title: `Budget used: ${g.title}`,
    summary,
    assigned: { kind: "person", id: g.owner },
    // the note only marks the card (the tasks module holds and refuses by it); the amount a press raises to is kept on the goal
    notes: { "goal.id": g.id, "goal.title": g.title, ...(toMicros !== undefined ? { "goal.raise_to": String(toMicros), "person.only": "1" } : {}) },
    // the button says what it does; the keys are the tasks module's own yes and no
    ...(toMicros !== undefined
      ? { actions: [{ key: "resolved", label: `Raise to ${money(toMicros)}`, note: "optional" }, { key: "cannot", label: TERMS.later.screen, note: "optional" }] }
      : {}),
    idempotencyKey: key,
  });
  const taskId = r?.task?.id;
  if (taskId) addTask(ctx.db, g.id, taskId, "notice");
  return taskId;
}

/** The budget door refused a step of a goal's project: one Needs-you card for the goal's owner. Only the server may ask; a second ask finds the open card, unless it offers too little for this step. */
export async function budgetCard(
  ctx: GoalsCtx,
  input: { goalId: string; limitMicros: number; usedMicros: number; stepMicros?: number; shortMicros?: number },
): Promise<{ taskId: string }> {
  ensure(ctx.db);
  if (!isSystem(ctx)) raise(ctx, "permission.no_grant", "That is for the server, not for a person.", { reason: "system_call" });
  const g = getGoal(ctx.db, input.goalId);
  if (!g || ENDED.has(g.status)) return raise(ctx, "validation.not_found", "That goal does not exist.");
  const from = g.budget.spendMicros ?? 0;
  const { limitMicros: limit, usedMicros: used, stepMicros: step = 0, shortMicros: short = 0 } = input;
  const need = from + short;
  const have = standing(g, need);
  if (have) return { taskId: have };
  const to = offerOf(g, Math.max(limit, from), short, step);
  const name = (await tryCall<{ agent?: { name?: string } }>(ctx, "agents.get", { agentId: g.leadAgentId }))?.agent?.name;
  const spent = used >= limit ? `the ${money(limit)}` : `${money(used)} of the ${money(limit)}`;
  const next = step > 0 ? `, and the next step may cost up to ${money(wholeCents(step))}` : "";
  const taskId = await makeCard(
    ctx,
    g,
    `${name || g.title} has used ${spent} set for this goal${next}. Raise it to ${money(to)}?`,
    `goal-budget-door:${g.id}:${limit}:${to}:${g.version}`, // a closed card must not be handed back as the new one, nor a card with another amount
    to,
  );
  if (!taskId) return raise(ctx, "internal.unavailable", "The budget card could not be made.");
  // the goal may have changed while the card was made: what is saved is the goal as it is now, with the card
  const now = getGoal(ctx.db, g.id);
  if (!now || ENDED.has(now.status) || (now.budget.spendMicros ?? 0) !== from) {
    await withdraw(ctx, taskId, "The goal's budget changed.");
    return { taskId };
  }
  const other = standing(now, need);
  if (other) {
    if (other !== taskId) await withdraw(ctx, taskId, "Another card asks this already.");
    return { taskId: other };
  }
  const old = now.budgetTaskId;
  now.budgetTaskId = taskId;
  now.pendingRaise = { cardTaskId: taskId, fromMicros: from, toMicros: to };
  together(ctx, () => {
    if (old !== taskId) retire(ctx, old);
    saveGoal(ctx, now);
  });
  await closeRetired(ctx, now, NEWER);
  return { taskId };
}

/** The open goals of a project that have a budget. */
export const openBudgets = (db: GoalsCtx["db"], projectId: string): Goal[] =>
  allGoals(db, "project_id = ?", projectId).filter((g) => !ENDED.has(g.status) && typeof g.budget.spendMicros === "number");

/** Take over the budget door's count: everything spent in the goal's project since the goal began. With two such goals in a project the door holds them to one sum and nobody can say whose a shared chat was, so each goes by its own turns. Call it on a goal with nothing unsaved: `g` is the goal as it is stored afterwards. */
export async function countMoney(ctx: GoalsCtx, g: Goal): Promise<void> {
  if (ENDED.has(g.status)) return; // what is spent in the project after the end is not the goal's
  let counted: number | undefined;
  if (g.projectId !== undefined && g.budget.spendMicros !== undefined && openBudgets(ctx.db, g.projectId).every((o) => o.id === g.id)) {
    const r = await tryCall<{ micros?: number }>(ctx, "engine.spend.used", { scope: `project:${g.projectId}`, atMs: ctx.now(), fromMs: g.createdAt });
    if (typeof r?.micros !== "number") return; // not read now: the last count stands, and the clock asks again
    counted = r.micros;
    // the goal may have changed while the engine answered: an older copy is never saved over it
    const now = getGoal(ctx.db, g.id);
    if (!now) return;
    for (const k of Object.keys(g)) delete (g as unknown as Record<string, unknown>)[k];
    Object.assign(g, now);
    if (ENDED.has(g.status)) return;
  }
  if (counted === g.projectMicros) return;
  if (counted === undefined) delete g.projectMicros;
  else g.projectMicros = counted;
  saveGoal(ctx, g);
}

const USED = "The budget is used";
export const pausedOnBudget = (g: Goal): boolean => g.status === "paused" && g.statusReason?.startsWith(USED) === true;

/** What the counted turns mean for the goal: a warning at 80%, and at 100% the goal is paused and its owner asked. Safe to repeat after a stop: each step is saved before the next, and a repeat goes on where it was. */
export async function weighBudget(ctx: GoalsCtx, g: Goal): Promise<void> {
  const b = g.budget;
  const used = Math.max(b.spendMicros ? spentOf(g) / b.spendMicros : 0, b.turns ? g.turns / b.turns : 0);
  if (used >= 1 && (LIVE.has(g.status) || pausedOnBudget(g))) {
    if (g.status !== "paused")
      together(ctx, () => {
        setStatus(ctx, g, "paused", `${USED}: ${budgetLine(g)}.`);
        oweBudgetCard(ctx, g);
        saveGoal(ctx, g);
      });
    await syncGrants(ctx, g);
    await askAfterPause(ctx, g);
    // once for each pause, however many answers still come in after it
    await post(ctx, g, `Paused: the budget is used (${budgetLine(g)}). Raise it to go on.`, `budget-full:${g.pausedAt}`);
  } else if (used >= 0.8 && !g.budgetWarned) {
    await post(ctx, g, `80% of the budget is used: ${budgetLine(g)}.`, `budget-80:${g.version}`);
    together(ctx, () => {
      g.budgetWarned = true;
      emit(ctx, g, "goal.budget_warned", { spentMicros: spentOf(g), turns: g.turns, budget: g.budget });
      note(ctx, g.id, "budget", `80% of the budget is used: ${budgetLine(g)}.`);
      saveGoal(ctx, g);
    });
  }
}

/** The clock's part: the owner of a goal paused on its budget has no card yet (a new owner, another budget, or a stop before it was made). */
export async function tendBudget(ctx: GoalsCtx, g: Goal): Promise<void> {
  if (!owesBudgetCard(ctx, g)) return;
  if (pausedOnBudget(g)) await askAfterPause(ctx, g);
  else budgetCardMade(ctx, g);
}

async function askAfterPause(ctx: GoalsCtx, g: Goal): Promise<void> {
  const b = g.budget;
  // more money does not help a goal that used up its turns, so no amount is offered then
  const limit = b.turns !== undefined && g.turns >= b.turns ? undefined : b.spendMicros;
  if (limit === undefined ? g.budgetTaskId : standing(g, limit)) return budgetCardMade(ctx, g);
  const to = limit === undefined ? undefined : offerOf(g, limit, 0, 0);
  const ask = to === undefined ? "Raise the budget to go on, or stop it." : `Raise the budget to ${money(to)}? The goal then goes on.`;
  const taskId = await makeCard(ctx, g, `${budgetLine(g)}. The goal is paused. ${ask}`, `goal-budget:${g.id}:${g.version}`, to);
  if (!taskId) return;
  const old = g.budgetTaskId;
  g.budgetTaskId = taskId;
  if (to !== undefined) g.pendingRaise = { cardTaskId: taskId, fromMicros: b.spendMicros ?? 0, toMicros: to };
  together(ctx, () => {
    if (old !== taskId) retire(ctx, old);
    budgetCardMade(ctx, g);
    saveGoal(ctx, g);
  });
  await closeRetired(ctx, g, NEWER);
  const until = await quietFor(ctx, g, g.owner);
  if (until !== undefined) await tryCall(ctx, "tasks.snooze", { taskId, until });
}
