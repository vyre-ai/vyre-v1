// Whose money the work in a task's own chat is. The chat names only its task, so the goal is found from the goal's own list of tasks: a note on a task can be changed by whoever holds it, and would move the money.
import { ensure, getGoal, goalOfTask, isSystem, raise } from "../projections.ts";
import type { GoalsCtx } from "../projections.ts";
import { isHostService } from "../../../lib/trust.ts";

const codeOf = (e: unknown): string => String((e as { error?: { code?: unknown } } | null)?.error?.code ?? "");

/** The project of the goal a task works for, also for a task made under one of the goal's tasks; nothing for a task of no goal. The server asks for any task, everybody else for a task they may read. A task that cannot be read is an error, never "no project": that would let its money pass the goal's budget. */
export async function ofTask(ctx: GoalsCtx, input: { taskId: string }): Promise<{ projectId?: string }> {
  ensure(ctx.db);
  const seen = new Set<string>();
  let allowed = isSystem(ctx);
  for (let id: string | undefined = input.taskId; id !== undefined && !seen.has(id); ) {
    seen.add(id);
    const known = goalOfTask(ctx.db, id);
    if (known && allowed) return projectOf(ctx, known.goalId);
    if (!ctx.call) return raise(ctx, "internal.unavailable", "The task could not be read.");
    let task: { parentTaskId?: string } | undefined;
    try {
      task = ((await ctx.call("tasks.get", { taskId: id })) as { task?: { parentTaskId?: string } }).task;
    } catch (e) {
      // the server reads every task there is, so for the server alone "not found" means it was deleted
      if (isHostService(ctx.principal as never) && codeOf(e).endsWith("not_found")) return {};
      throw e;
    }
    allowed = true;
    if (known) return projectOf(ctx, known.goalId);
    id = task?.parentTaskId;
  }
  return {};
}

function projectOf(ctx: GoalsCtx, goalId: string): { projectId?: string } {
  const projectId = getGoal(ctx.db, goalId)?.projectId;
  return projectId === undefined ? {} : { projectId };
}
