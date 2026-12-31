// What a goal's next check-in reads: its steps, its report, its plan, its answers. Whoever changes any of it is asked about here first, in one place for every action: a turn nobody asked for takes the person's word off the goal
// (modules/engine/word.ts, touchWord). Told first, so tasks made by the same call have the word that is left, and it fails loud.
import { isTrustedService } from "../../../lib/trust.ts";
import { canSee, getGoal, goalOfTask } from "../projections.ts";
import type { GoalsCtx } from "../projections.ts";

type Handler = (ctx: GoalsCtx, input: never) => unknown;
/** They only read. */
export const READS: ReadonlySet<string> = new Set([
  "goals.activity", "goals.board.list", "goals.brief", "goals.count", "goals.get", "goals.list", "goals.of_task", "goals.pending_raise", "goals.project_budgets", "goals.quiet_until", "goals.search_past", "goals.sources",
]);
/** Which goal, and nothing said about it. */
const PLAIN: ReadonlySet<string> = new Set(["goalId", "taskId", "idempotencyKey", "expectedVersion"]);

export function wordsTouched<T extends Record<string, Handler>>(all: T): T {
  const front = (run: Handler): Handler => async (ctx, input: Record<string, unknown>) => {
    if (!isTrustedService(ctx.principal) && Object.entries(input).some(([k, v]) => v !== undefined && !PLAIN.has(k))) {
      const id = typeof input["goalId"] === "string" ? input["goalId"] : typeof input["taskId"] === "string" ? goalOfTask(ctx.db, input["taskId"])?.goalId : undefined;
      const g = id === undefined ? undefined : getGoal(ctx.db, id);
      if (g && canSee(ctx, g)) await ctx.call?.("host.hook.call.engine.touch_word", { input: { ids: [g.id] } });
    }
    return run(ctx, input as never);
  };
  return Object.fromEntries(Object.entries(all).map(([cap, run]) => [cap, READS.has(cap) ? run : front(run)])) as T;
}
