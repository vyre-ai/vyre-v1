// The ledger the step budget reads (K9): what has been spent, what the budget is, the ask when a step is refused, and the charge for a hold that ran out. The host binds the kernel's BudgetSource to the modules
// through capabilities, because a module may only read its own tables:
//   Space   used   engine.spend.used  { scope: "space", atMs }  -> { micros }   the calendar month in the Space's time zone
//           limit  engine.spend.limit { scope: "space", atMs }  -> { micros: number | null }   (it throws when the setting cannot be read: the step is refused)
//           asked  engine.spend.ask_raise { scope, limit, used, threadId? }   the engine's own card, once per scope and limit value
//   Project limit  the sum of the open goals' budgets, numbers only, from goals.project_budgets (the server's own read: a goal nobody in the chat may open still counts); null when none has a budget
//           used   engine.spend.used { scope: "project:<id>", atMs, fromMs }  since the oldest of those goals began: a goal's budget is for the goal's whole life, so it is spent once
//           asked  goals.budget_card { goalId, limitMicros, usedMicros, stepMicros, shortMicros }: one Needs-you card for the goal's owner ("<agent> has used the $0.05 set for this goal. Raise it to $0.10?"); pressing Done raises that goal's budget
//   charge  engine.spend.charge { projectId, micros }  a cost row for a hold that ran out, on the project it was reserved under
// `call` is the host's own call as the system. A figure that does not come back as a finite number is not guessed: the budget fails closed on it.
import type { BudgetHit, BudgetSource } from "../../../kernel/src/door/budget.ts";

export interface HostBudgetSourceDeps {
  call(cap: string, input: unknown): Promise<unknown>;
  now(): number;
  /** where a card that could not be made is written down */
  log?(msg: string, attrs?: Record<string, unknown>): void;
}

const rec = (v: unknown): Record<string, unknown> => (v !== null && typeof v === "object" ? (v as Record<string, unknown>) : {});
interface GoalBudget {
  goalId: string;
  budgetMicros: number;
  startedAt: number;
}

const isProject = (scope: string): boolean => scope.startsWith("project:");
/** What a person reads when a limit still has money, and work that runs now holds it. */
export const HELD_LINE = "Other work that is running holds the rest of a spending limit. Try again when it is done.";

/** A budget has room for the step, and only steps that run now hold it: it fits as soon as they end. */
export const onlyHeld = (hit: BudgetHit): boolean => hit.used + hit.ceiling <= hit.limit;

export function createHostBudgetSource(d: HostBudgetSourceDeps): BudgetSource {
  /** The project's open goals that carry a budget, oldest first: numbers only, read by the server (goals.project_budgets), so a goal nobody in the chat may open still counts. Fail closed on anything unreadable. */
  async function budgetsOf(projectId: string): Promise<GoalBudget[]> {
    const listed = rec(await d.call("goals.project_budgets", { projectId }))["goals"];
    if (!Array.isArray(listed)) throw new Error("the project's goal budgets could not be read");
    return listed
      .map((g) => {
        const r = rec(g);
        if (typeof r["goalId"] !== "string" || !Number.isFinite(r["budgetMicros"]) || !Number.isFinite(r["startedAt"])) throw new Error("a goal budget of the project could not be read");
        return { goalId: r["goalId"], budgetMicros: r["budgetMicros"] as number, startedAt: r["startedAt"] as number };
      })
      .sort((x, y) => x.startedAt - y.startedAt);
  }
  async function ask(hit: BudgetHit): Promise<string | void> {
    if (!isProject(hit.scope)) {
      const got = rec(await d.call("engine.spend.ask_raise", { scope: hit.scope, limit: hit.limit, used: hit.used, ...(hit.ref !== undefined ? { threadId: hit.ref } : {}), ...(hit.who !== undefined ? { asker: hit.who } : {}) }));
      return typeof got["line"] === "string" ? got["line"] : undefined;
    }
    // a project's budget is its goal's: the goals module makes the card for the goal's owner (goals.budget_card, the server's call), and pressing Done on it raises that goal's budget
    const oldest = (await budgetsOf(hit.scope.slice("project:".length)))[0];
    if (!oldest) return;
    const shortMicros = Math.max(0, Math.ceil(hit.used + hit.reserved + hit.ceiling - hit.limit));
    await d.call("goals.budget_card", { goalId: oldest.goalId, limitMicros: oldest.budgetMicros, usedMicros: hit.used, stepMicros: Math.ceil(hit.ceiling), shortMicros });
  }
  return {
    async used(scope) {
      if (!isProject(scope)) return rec(await d.call("engine.spend.used", { scope, atMs: d.now() }))["micros"] as number;
      const goals = await budgetsOf(scope.slice("project:".length));
      // a goal's budget is for its whole life: the spend counts from when the oldest goal that has one began
      const from = goals.length > 0 ? goals[0]!.startedAt : undefined;
      if (from === undefined) throw new Error("the project has no goal with a budget, so there is no spend to count");
      return rec(await d.call("engine.spend.used", { scope, atMs: d.now(), fromMs: from }))["micros"] as number;
    },
    async limit(scope) {
      if (!isProject(scope)) {
        const m = rec(await d.call("engine.spend.limit", { scope, atMs: d.now() }))["micros"];
        if (m === undefined) throw new Error("engine.spend.limit gave no figure"); // null is "no cap"; nothing at all is not an answer
        return m === null ? null : (m as number);
      }
      const goals = await budgetsOf(scope.slice("project:".length));
      return goals.length === 0 ? null : goals.reduce((n, g) => n + g.budgetMicros, 0);
    },
    async asked(hit: BudgetHit) {
      if (onlyHeld(hit)) return isProject(hit.scope) ? undefined : HELD_LINE; // the money is there, running steps hold it: more of it is not what is needed
      // asked at every refused step: the engine keeps a limit to one card for its day or month, and a goal knows when its card offers too little or was answered No
      try {
        return await ask(hit);
      } catch (e) {
        // the budget is reached whether or not the owner's card could be made: the step is refused with the budget line, and the next refusal asks again
        d.log?.("the card that asks to raise a budget could not be made", { scope: hit.scope, error: e instanceof Error ? e.message : String(e) });
      }
    },
    async charge({ project, micros, ref, who }) {
      await d.call("engine.spend.charge", { projectId: project, micros, ...(ref !== undefined ? { threadId: ref } : {}), ...(who !== undefined ? { personId: who } : {}) });
    },
  };
}
