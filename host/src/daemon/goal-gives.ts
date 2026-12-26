// When a goal starts, goes on or ends, the goals module carries what its owner allowed over to the goal's chats (gate.grants.goal). Does that call give anything the server can not see the owner gave?
import type { ScopedDb } from "../../../packages/contracts/src/ctx.ts";
import { allowsList } from "../../../lib/goal-allows.ts";

type Db = Pick<ScopedDb, "all">;
/** The states a goal runs in (modules/goals/projections.ts, LIVE; the test holds the two together). */
export const RUNS: ReadonlySet<string> = new Set(["planning", "active", "waiting", "stuck"]);
const has = (db: Db, table: string): boolean => db.all("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", table).length > 0;

/**
 * Whose goal it is, whether it runs and which chats are its own is read from what is stored, never taken from the call. True means a person is asked. A goal is stored after this call, so one that was paused
 * still reads as paused here: an agent that starts it again asks before the old permissions come back.
 * `restarts` is the person who said yes to exactly that start (goals.resume), whose card named these permissions: the owner is not asked a second time.
 */
export function goalGives(db: Db | null, input: unknown, restarts?: string): boolean {
  const { goalId, person, threads, set } = (input ?? {}) as { goalId?: unknown; person?: unknown; threads?: unknown; set?: unknown };
  if (set !== undefined) return true;
  if (!db || typeof goalId !== "string" || typeof person !== "string" || !Array.isArray(threads)) return true;
  if (threads.length === 0) return false; // it only ends what was there
  if (!has(db, "gate_grants") || !has(db, "goals_goal") || !has(db, "goals_thread")) return true;
  // the owner allowed this goal nothing, so there is nothing to carry over
  if (db.all("SELECT 1 FROM gate_grants WHERE kind = 'goal_def' AND subject_id = ? AND person = ? LIMIT 1", goalId, person).length === 0) return false;
  const goal = db.all("SELECT owner, status FROM goals_goal WHERE id = ?", goalId)[0] as { owner: string; status: string } | undefined;
  if (!goal || goal.owner !== person || !(RUNS.has(goal.status) || (goal.status === "paused" && restarts === person))) return true;
  const own = new Set(db.all("SELECT thread_id FROM goals_thread WHERE goal_id = ?", goalId).map((r) => String((r as { thread_id: unknown }).thread_id)));
  return !threads.every((t) => own.has(String(t)));
}

/** What a goal's owner allowed it, in words, read from what the Gate keeps and not from what the goal says of itself. */
export function goalMay(db: Db | null, goalId: string): string[] {
  if (!db || !has(db, "gate_grants") || !has(db, "goals_goal")) return [];
  return allowsList(db.all("SELECT d.act, d.target FROM gate_grants d JOIN goals_goal g ON g.id = d.subject_id AND g.owner = d.person WHERE d.kind = 'goal_def' AND d.subject_id = ?", goalId));
}

/** An agent asks to start its owner's paused goal again (goals.resume). When that brings permissions back the owner is asked first, on the start itself. For anybody else's goal the goals module says no, and no card is made. */
export function restartGives(db: Db | null, input: unknown, asker: string | undefined): boolean {
  const { goalId } = (input ?? {}) as { goalId?: unknown };
  if (!db || typeof goalId !== "string") return true;
  if (!has(db, "gate_grants") || !has(db, "goals_goal")) return true;
  const goal = db.all("SELECT owner, status FROM goals_goal WHERE id = ?", goalId)[0] as { owner: string; status: string } | undefined;
  if (!goal || goal.owner !== asker || goal.status !== "paused") return false;
  return db.all("SELECT 1 FROM gate_grants WHERE kind = 'goal_def' AND subject_id = ? AND person = ? LIMIT 1", goalId, goal.owner).length > 0;
}
