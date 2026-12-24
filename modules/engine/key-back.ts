// A person signing in brings their key back to this host. Work of theirs that waits for a full plan, or for a yes to a paid key, can be answered by their own sign-in again, so it is due at once and not at its hour.
import type { Db } from "./projections.ts";

/** `closed` remembers, from one look to the next, whose key was away while their work waited. The engine also adds someone whose turn was refused for that while it was not a queued message. Returns who got their key back. */
export function dueAgain(db: Db, held: (person: string) => boolean, closed: Set<string>, now: number): string[] {
  const waiting = db.all(
    "SELECT DISTINCT from_principal AS person FROM engine_thread_queue WHERE state = \x27queued\x27 AND held_until > ? AND from_principal LIKE \x27usr%\x27",
    now,
  ) as Array<{ person: string }>;
  for (const { person } of waiting) if (!held(person)) closed.add(person);
  const back = [...closed].filter(held);
  for (const person of back) {
    closed.delete(person);
    db.run("UPDATE engine_thread_queue SET held_until = ? WHERE state = \x27queued\x27 AND from_principal = ? AND held_until > ?", now, person, now);
  }
  return back;
}
