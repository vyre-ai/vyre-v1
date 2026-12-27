// When another AI has worked in a chat since this one last finished an answer there, this one is told so and gets the chat's page (context.ts). It is read from the saved turns as the answer starts, not noted when a
// model is picked: so it holds for the model button, for a backup account that takes over by itself, and after a restart.
import type { Db } from "./projections.ts";
import { CLI_DRIVERS } from "./node-turns.ts";

/** Who keeps the memory of a chat: each program its own session; every key account shares the one log Vyre keeps (cli-sessions.ts). */
const memoryOf = (driver: string): string => (CLI_DRIVERS.has(driver) ? driver : "api");

export const TAKING_OVER =
  "Another AI worked in this chat before you, so what you hold of it is missing or older than the chat. Carry on as the same agent and do not mention the change unless asked.";

/**
 * The line for an answer that starts after another AI started one, counted from this AI's own last finished answer in the chat. How the other one ended does not matter: a failed or stopped
 * answer is work this AI knows nothing about. Its own failed answer does not use the page up.
 */
export function takingOver(db: Pick<Db, "all">, at: { threadId: string; agentId: string; turnId: string; driver: string }): string | undefined {
  const own = memoryOf(at.driver);
  const clis = [...CLI_DRIVERS];
  const [mine, names] = own === "api" ? [`engine NOT IN (${clis.map(() => "?").join(", ")})`, clis] : ["engine = ?", [own]];
  const here = [at.threadId, at.agentId, at.turnId, ...names];
  // "chat" is a turn whose account was never recorded: it says nothing about who answered. A queued one has not started.
  const other = db.all(
    `SELECT 1 FROM engine_turns WHERE thread_id = ? AND agent_id = ? AND turn_id <> ? AND NOT (${mine}) AND engine <> 'chat' AND state <> 'queued'
       AND qseq > COALESCE((SELECT MAX(qseq) FROM engine_turns WHERE thread_id = ? AND agent_id = ? AND turn_id <> ? AND ${mine} AND engine <> 'chat' AND state = 'completed'), -1) LIMIT 1`,
    ...here,
    ...here,
  );
  return other.length > 0 ? TAKING_OVER : undefined;
}
