// Which goal wake-up a turn belongs to, and the wake-ups that still wait in line. A goal's wake-up is a queue row named `goal:<wakeId>:<attempt>` (goal-wake.ts); its turn_id is set once its turn began.
import type { EngineCtx } from "../projections.ts";

type Db = EngineCtx["db"];
type Row = { qseq?: unknown; about?: unknown };
const ABOUT = "goal:";
const nameOf = (r: Row | undefined): string | undefined =>
  typeof r?.about === "string" && r.about.startsWith(ABOUT) ? r.about.slice(ABOUT.length) : undefined;

export const aboutWake = (wakeId: string, attempt: number): string => `${ABOUT}${wakeId}:${attempt}`;

/** The goal wake-up (`<wakeId>:<attempt>`) a turn belongs to: the one its own row was started for, else the last one this agent has begun in the chat. One that still waits in line has not begun. */
export function goalWakeOf(db: Db, threadId: string, agentId: string, qseq?: number): string | undefined {
  const own =
    qseq === undefined
      ? undefined
      : nameOf(db.all("SELECT about FROM engine_thread_queue WHERE thread_id = ? AND qseq = ?", threadId, qseq)[0] as Row | undefined);
  return (
    own ??
    nameOf(
      db.all(
        "SELECT about FROM engine_thread_queue WHERE thread_id = ? AND agent_id = ? AND turn_id IS NOT NULL AND state <> 'queued' AND about LIKE 'goal:%' ORDER BY qseq DESC LIMIT 1",
        threadId,
        agentId,
      )[0] as Row | undefined,
    )
  );
}

/** Takes a goal chat's wake-ups that still wait in line out of it: every try of one wake-up, or all of them. One that has started is left alone. */
export function leaveLine(db: Db, threadId: string, wakeId?: string): void {
  const waiting = db.all(
    "SELECT qseq, about FROM engine_thread_queue WHERE thread_id = ? AND state = 'queued' AND about LIKE 'goal:%'",
    threadId,
  ) as Row[];
  for (const r of waiting)
    if (wakeId === undefined || nameOf(r)?.replace(/:\d+$/, "") === wakeId)
      db.run("UPDATE engine_thread_queue SET state = 'cancelled' WHERE thread_id = ? AND qseq = ? AND state = 'queued'", threadId, r.qseq);
}

/** The wake-ups of a goal chat that were taken out of the line before their turn began, newest first. Only the newest can still be open, a few more are read for a late try. */
export function neverBegan(db: Db, threadId: string): Array<{ wakeId: string; attempt: number }> {
  const rows = db.all(
    "SELECT about FROM engine_thread_queue WHERE thread_id = ? AND state = 'cancelled' AND turn_id IS NULL AND about LIKE 'goal:%' ORDER BY qseq DESC LIMIT 5",
    threadId,
  ) as Row[];
  return rows.flatMap((r) => {
    const m = /^(.+):(\d+)$/.exec(nameOf(r) ?? "");
    return m ? [{ wakeId: m[1]!, attempt: Number(m[2]) }] : [];
  });
}
