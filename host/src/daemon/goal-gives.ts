// When a goal starts, goes on or ends, the goals module carries what its owner allowed over to the goal's chats (gate.grants.goal). Does that call give anything the server can not see the owner gave?
import type { ScopedDb } from "../../../packages/contracts/src/ctx.ts";

type Db = Pick<ScopedDb, "all">;
/** The states a goal runs in (modules/goals/projections.ts, LIVE; the test holds the two together). */
export const RUNS: ReadonlySet<string> = new Set(["planning", "active", "waiting", "stuck"]);
const has = (db: Db, table: string): boolean => db.all("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", table).length > 0;

/**
 * Whose goal it is, whether it runs and which chats are its own is read from what is stored, never taken from the call. True means a person is asked. A goal is stored after this call, so one that was paused
 * still reads as paused here: an agent that starts it again asks before the old permissions come back.
 */
export function goalGives(db: Db | null, input: unknown): boolean {
  const { goalId, person, threads, set } = (input ?? {}) as { goalId?: unknown; person?: unknown; threads?: unknown; set?: unknown };
  if (set !== undefined) return true;
  if (!db || typeof goalId !== "string" || typeof person !== "string" || !Array.isArray(threads)) return true;
  if (threads.length === 0) return false; // it only ends what was there
  if (!has(db, "gate_grants") || !has(db, "goals_goal") || !has(db, "goals_thread")) return true;
  // the owner allowed this goal nothing, so there is nothing to carry over
  if (db.all("SELECT 1 FROM gate_grants WHERE kind = 'goal_def' AND subject_id = ? AND person = ? LIMIT 1", goalId, person).length === 0) return false;
  const goal = db.all("SELECT owner, status FROM goals_goal WHERE id = ?", goalId)[0] as { owner: string; status: string } | undefined;
  if (!goal || goal.owner !== person || !RUNS.has(goal.status)) return true;
  const own = new Set(db.all("SELECT thread_id FROM goals_thread WHERE goal_id = ?", goalId).map((r) => String((r as { thread_id: unknown }).thread_id)));
  return !threads.every((t) => own.has(String(t)));
}
