// Work that repeats: the same changes, in the same order, asked for by the same person in three separate turns within 30 days. Only that person is offered it.
import type { Db } from "./projections.ts";

const TIMES = 3;
const KEPT_MS = 30 * 24 * 60 * 60 * 1000;

export function noteWork(db: Db, now: number, event: { payload?: Record<string, unknown>; runId?: string }): void {
  const { did, askedBy, turnId, threadId } = event.payload ?? {};
  // a Run's own turn is an Automation already
  if (event.runId || !Array.isArray(did) || did.length === 0 || typeof askedBy !== "string" || typeof turnId !== "string" || typeof threadId !== "string") return;
  const work = JSON.stringify(did);
  db.run(`DELETE FROM automations_done WHERE at < ?`, now - KEPT_MS);
  db.run(`INSERT OR IGNORE INTO automations_done (turn_id, person, work, thread_id, at) VALUES (?, ?, ?, ?, ?)`, turnId, askedBy, work, threadId, now);
  const [seen] = db.all(`SELECT COUNT(*) AS n FROM automations_done WHERE person = ? AND work = ?`, askedBy, work) as Array<{ n: number }>;
  if (seen!.n >= TIMES) db.run(`INSERT OR IGNORE INTO automations_noticed (person, work, thread_id, state, at) VALUES (?, ?, ?, 'open', ?)`, askedBy, work, threadId, now);
}
