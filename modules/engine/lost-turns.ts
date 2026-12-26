// An answer is lost when nothing holds its chat and nothing is left that would finish it: its row would read "running" for ever. Nothing here goes by age. A row whose queue row
// still says running is left to recovery (runtime.ts recoverStale), which starts that work again; so is one put back in line or paused. A turn that waits for a person, a plan or a budget is not "running" and is never looked at.
import { ensureExtra } from "./handlers/extra/schema.ts";
import { rows, str } from "./handlers/extra/util.ts";
import type { EngineCtx } from "./projections.ts";

/** An answer starting or ending at this very moment can look lost: it has to look so twice, this far apart. */
export const LOOK_AGAIN_MS = 10_000;

/** `seen` keeps when each row first looked lost. Returns how many were closed. */
export function closeLostTurns(ctx: EngineCtx, seen: Map<string, number>): number {
  ensureExtra(ctx.db);
  const now = ctx.now();
  const lost = rows(
    ctx,
    `SELECT t.turn_id, t.thread_id, t.agent_id, t.trace_id,
            COALESCE((SELECT MAX(b.at) FROM engine_turn_blocks b WHERE b.turn_id = t.turn_id), t.started_at) AS last_seen
       FROM engine_turns t
      WHERE t.state = \u0027running\u0027
        AND NOT EXISTS (SELECT 1 FROM engine_thread_lease l WHERE l.thread_id = t.thread_id AND l.expires_at > ?)
        AND NOT EXISTS (SELECT 1 FROM engine_thread_queue q WHERE q.thread_id = t.thread_id AND q.qseq = COALESCE(t.row_qseq, t.qseq) AND q.state IN (\u0027running\u0027, \u0027stopping\u0027, \u0027queued\u0027, \u0027paused\u0027))
      LIMIT 200`,
    now,
  );
  const still = new Set(lost.map((r) => str(r["turn_id"])));
  for (const id of seen.keys()) if (!still.has(id)) seen.delete(id);
  let closed = 0;
  for (const r of lost) {
    const turnId = str(r["turn_id"]);
    const first = seen.get(turnId);
    if (first === undefined) seen.set(turnId, now);
    if (first === undefined || now - first < LOOK_AGAIN_MS) continue;
    // it ended when it was last seen doing something, not now: weeks of standing still are not weeks of work
    ctx.db.run(
      "UPDATE engine_turns SET state = \u0027failed\u0027, ended_at = ?, error = ? WHERE turn_id = ? AND state = \u0027running\u0027",
      r["last_seen"],
      JSON.stringify({
        code: "host_restarted",
        message: "This answer was cut off.",
        next: [],
        traceId: str(r["trace_id"]),
      }),
      turnId,
    );
    seen.delete(turnId);
    closed++;
    // "cancelled", not "failed": it clears every "working" sign, but a goal told of a failure asks its lead agent again, which costs money, and these answers can be weeks old
    const threadId = str(r["thread_id"]);
    ctx.emit("turn.cancelled", threadId, { turnId, threadId, agentId: str(r["agent_id"]) });
  }
  return closed;
}
