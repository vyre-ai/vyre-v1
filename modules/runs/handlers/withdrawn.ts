// A Run that waits for a task stops when that task is withdrawn: nobody will ever finish it.
import { allWaits, findRun } from "../projections.ts";
import type { RunsCtx } from "../projections.ts";
import { finishRun } from "./engine.ts";

const namesWithdrawn = (cancel: unknown): boolean => {
  const events = Array.isArray(cancel) ? cancel : (cancel as { events?: unknown } | undefined)?.events;
  return Array.isArray(events) && events.includes("task.withdrawn");
};

/** Only the wait bound to this very task ends. The general wake() is not used: it would end every Run that names the event. */
export async function stopForWithdrawn(ctx: RunsCtx, payload: unknown): Promise<string[]> {
  const taskId = (payload as { taskId?: unknown } | null)?.taskId;
  if (typeof taskId !== "string") return [];
  const stopped: string[] = [];
  for (const w of allWaits(ctx.db)) {
    if (w.taskId !== taskId || !namesWithdrawn(w.cancelOn)) continue;
    const run = findRun(ctx.db, w.runId);
    if (!run || run.status !== "waiting") continue;
    await finishRun(ctx, run, "stopped", { by: "system", reason: "The task it waited for was withdrawn." });
    stopped.push(run.id);
  }
  return stopped;
}
