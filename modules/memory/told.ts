// What an agent was already told in a chat (memory_pointer_log), and which answer used which memory (memory_recall_log): ids only, never words. The ref of a told row is "<agent> <asker> fact:<fact>"; rows from
// before beta 10 have neither, and the oldest are the bare fact id. When a fact, an agent, a chat or a person is gone for good, its rows go too.
import { tryRun } from "../../lib/erase-agent.ts";
import type { Db } from "./projections.ts";

// tryRun: the recall log is made on first use, so it may not be there yet
type RunDb = Pick<Db, "run">;

/** A fact that is gone for good leaves no trace in the list, whichever agent was told it. */
export function forgetTold(db: RunDb, factId: string): void {
  const end = `fact:${factId}`;
  tryRun(db, "DELETE FROM memory_pointer_log WHERE ref = ? OR substr(ref, ?) = ?", factId, -end.length, end);
  tryRun(db, "DELETE FROM memory_recall_log WHERE kind = 'fact' AND ref = ?", factId);
}

/** An agent deleted for good: what it was told, for whomever it worked. */
export function forgetToldAgent(db: RunDb, agentId: string): void {
  const start = `${agentId} `;
  tryRun(db, "DELETE FROM memory_pointer_log WHERE substr(ref, 1, ?) = ?", start.length, start);
  tryRun(db, "DELETE FROM memory_recall_log WHERE agent_id = ?", agentId);
}

/** A chat erased for good. */
export function forgetToldChat(db: RunDb, threadId: string): void {
  for (const t of ["memory_pointer_log", "memory_pointer_state", "memory_recall_log"])
    tryRun(db, `DELETE FROM ${t} WHERE thread_id = ?`, threadId);
}

/** A person removed from the Space: what any agent was told while it worked for them. */
export function forgetToldPerson(db: RunDb, person: string): void {
  tryRun(db, "DELETE FROM memory_pointer_log WHERE instr(ref, ?) > 0", ` ${person} `);
  tryRun(db, "DELETE FROM memory_recall_log WHERE asker = ?", person);
}
