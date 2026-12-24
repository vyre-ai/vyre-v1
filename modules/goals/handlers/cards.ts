// Cards a goal has moved on from, and the budget question it still owes its owner. Both are kept with the save of the goal, so a stop in between loses neither: the clock's next look goes on with them.
import type { Goal, GoalsCtx } from "../projections.ts";
import { tryCall } from "./life.ts";

const OWED = "ask:budget";

/** The goal has let go of this card: it is taken back now by closeRetired, or by the clock. Called with the save of the goal. */
export function retire(ctx: GoalsCtx, taskId: string | undefined): void {
  if (taskId) ctx.db.run("UPDATE goals_task SET role = 'retired' WHERE task_id = ? AND role = 'notice'", taskId);
}

/** Takes back every card the goal let go of. One that could not be taken back stays on the list. */
export async function closeRetired(ctx: GoalsCtx, g: Goal, why: string): Promise<void> {
  for (const r of ctx.db.all("SELECT task_id FROM goals_task WHERE goal_id = ? AND role = 'retired'", g.id) as Array<{ task_id: string }>) {
    const taskId = r.task_id;
    if (!(await tryCall(ctx, "tasks.withdraw", { taskId, note: why }))) {
      const state = (await tryCall<{ task?: { state?: string } }>(ctx, "tasks.get", { taskId }))?.task?.state;
      if (state !== "done" && state !== "canceled") continue;
    }
    ctx.db.run("UPDATE goals_task SET role = 'notice' WHERE task_id = ?", taskId);
  }
}

/** The goal is paused on its budget and its owner has no card about it yet. Called with the save of the goal. */
export function oweBudgetCard(ctx: GoalsCtx, g: Goal): void {
  ctx.db.run("INSERT OR REPLACE INTO goals_step (goal_id, step_id, title, state, by, at) VALUES (?, ?, NULL, 'started', 'budget', ?)", g.id, OWED, ctx.now());
}
export const owesBudgetCard = (ctx: GoalsCtx, g: Goal): boolean =>
  ctx.db.all("SELECT 1 AS x FROM goals_step WHERE goal_id = ? AND step_id = ?", g.id, OWED).length > 0;
export function budgetCardMade(ctx: GoalsCtx, g: Goal): void {
  ctx.db.run("DELETE FROM goals_step WHERE goal_id = ? AND step_id = ?", g.id, OWED);
}
