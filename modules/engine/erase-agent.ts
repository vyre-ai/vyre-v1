// What the engine itself keeps of an agent that is deleted for good: the log of what it read and said, the summaries made from it, the program's session ids, and the tool calls and results of its turns.
// Its one-to-one chats go whole, by the same erase a deleted chat uses. In a chat with others only this agent's own record goes; the messages and the other agents' logs stay.
import type { Db } from "./projections.ts";
import { tryAll, tryRun } from "../../lib/erase-agent.ts";
import { closeWarm, eraseConversation, followDelete } from "./cli-sessions.ts";
import { CONTENT } from "./erase.ts";

/** Every chat the engine holds something of this agent in, read from the registry of erase.ts so a new table is never forgotten here. */
function chatsOf(db: Db, agentId: string): string[] {
  const out = new Set<string>();
  for (const [table, e] of Object.entries(CONTENT))
    if (e.conversation)
      for (const r of tryAll(db, `SELECT DISTINCT thread_id FROM "${table}" WHERE agent_id = ?`, agentId))
        out.add(String(r["thread_id"]));
  return [...out];
}

/** Clear it. `own` are its one-to-one chats. Safe to run again: the job repeats a step that was cut off. */
export function eraseAgentRecord(db: Db, agentId: string, own: readonly string[]): void {
  const turns = "SELECT turn_id FROM engine_turns WHERE agent_id = ?";
  // before the chats: the turns are how the tool results are found
  for (const table of ["engine_turn_blocks", "engine_turn_journal", "engine_turn_info"])
    tryRun(db, `DELETE FROM ${table} WHERE turn_id IN (${turns})`, agentId);
  tryRun(db, "DELETE FROM engine_hello WHERE agent_id = ?", agentId);
  tryRun(db, "DELETE FROM engine_turn_journal WHERE turn_id LIKE ?", `job:%:${agentId}:%`); // its kept jobs in any chat (turn-engine/jobs.ts)
  for (const threadId of own) followDelete(db, { threadId });
  for (const threadId of chatsOf(db, agentId)) {
    eraseConversation(db, { threadId, agentId });
    closeWarm(threadId);
  }
}
