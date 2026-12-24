// When an agent's job is over, for the tabs it opened in a person's Chrome: every chat it worked in is closed and it has no turn running. One answer finishing is not the end: the person may answer its
// question much later, and the pages must still be there. Kept in the database (0007): a chat that is open and quiet since before a restart still counts.
import type { Db } from "./projections.ts";

export function worksIn(db: Db, agent: string, thread: string): void {
  db.run("INSERT INTO computers_chrome_chats (agent_id, thread_id, closed) VALUES (?, ?, 0) ON CONFLICT (agent_id, thread_id) DO UPDATE SET closed = 0", agent, thread);
}

/** The chat was closed: the agents that have no other open chat now. */
export function chatClosed(db: Db, thread: string): string[] {
  const inIt = db.all("SELECT agent_id FROM computers_chrome_chats WHERE thread_id = ? AND closed = 0", thread) as Array<{ agent_id: string }>;
  db.run("UPDATE computers_chrome_chats SET closed = 1 WHERE thread_id = ?", thread);
  return inIt.map((r) => r.agent_id).filter((agent) => allClosed(db, agent));
}

/** True when the agent was seen working and every chat it worked in has been closed. */
export function allClosed(db: Db, agent: string): boolean {
  const [r] = db.all("SELECT COUNT(*) AS seen, SUM(closed = 0) AS open FROM computers_chrome_chats WHERE agent_id = ?", agent) as Array<{ seen: number; open: number | null }>;
  return !!r && r.seen > 0 && !r.open;
}
