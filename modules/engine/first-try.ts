// Work that met a full AI plan or a used-up budget takes more than one try, and each try is a turn of its own. In the list of work it stays one entry: the first try's.
import type { Db } from "./projections.ts";

type Row = Record<string, unknown>;

/** Ends of a try nobody was told the work ended with: a full plan, a used-up budget or one that other work holds, and a server that stopped before the try did anything (such a try may still read as running). */
const SAME_WORK = /"code":"(provider\.rate_limited|engine\.goal_budget(_busy)?|engine\.ai_paused|host_restarted)"/;

/** The first turn of the unbroken run of tries this turn belongs to. A try that had used tools when its server died is told as lost, so the one after it starts an entry of its own. */
export function firstTryOf(db: Db, turnId: string): string {
  const row = db.all(
    "SELECT thread_id, qseq FROM engine_thread_queue WHERE turn_id = ? AND held_until IS NOT NULL",
    turnId,
  )[0] as Row | undefined;
  if (!row) return turnId;
  const before = db.all(
    "SELECT turn_id, state, error FROM engine_turns WHERE thread_id = ? AND row_qseq = ? AND turn_id <> ? ORDER BY qseq DESC",
    row["thread_id"],
    row["qseq"],
    turnId,
  ) as Row[];
  let first = turnId;
  for (const t of before) {
    if (t["state"] !== "running" && !(t["state"] === "failed" && SAME_WORK.test(String(t["error"])))) break;
    first = String(t["turn_id"]);
  }
  return first;
}
