// A request to share a fact with more people (memory.promote) ends when the fact itself is taken away: what somebody forgot is not saved for everyone by a late yes.
import { actorOf, orNull, rowsOf, str } from "../projections.ts";
import type { MemCtx } from "../projections.ts";

/** Close the approver's task once the request is decided. A task module that is away must not undo the decision. Says whether it closed. */
export async function closeTask(ctx: MemCtx, taskId: string | null, to: "done" | "canceled", note: string): Promise<boolean> {
  if (!taskId) return true;
  try {
    await ctx.call("tasks.transition", { taskId, to, note });
    return true;
  } catch (e) {
    ctx.log.warn("the promotion task could not be closed", { taskId, reason: e instanceof Error ? e.name : "error" });
    return false;
  }
}

/** End the open requests about these facts, with their cards. A card that would not close keeps its request, so Deny on it still works; Allow is refused either way (applyPromotion). No event of its own: that the fact was removed or changed is told by whoever does it. */
export async function endRequests(ctx: MemCtx, factIds: Iterable<string>, why: string): Promise<void> {
  const by = actorOf(ctx);
  for (const factId of factIds)
    for (const r of rowsOf(ctx.db, "SELECT id, task_id FROM memory_promotions WHERE fact_id = ? AND status = 'pending'", factId)) {
      const id = str(r["id"]);
      if (!(await closeTask(ctx, orNull(r["task_id"]), "canceled", why))) continue;
      ctx.db.run("UPDATE memory_promotions SET status = 'rejected', decided_by = ?, decided_at = ?, note = ? WHERE id = ?", by, ctx.now(), why, id);
    }
}
