// An agent that opens a chat can wake somebody on a person's plan, so its doors are limited by the hour: a run that loops stops by itself, and one that works through the night goes on with no person needed.
// Every door that makes a chat for an agent counts here: a side chat or a hand-off (g24d.ts), a new chat (thread.ts), a fork (g27.ts) and a continuation (continue.ts). The count is one per person, across all
// their agents, and each chat drops off it an hour after it was opened. It is kept in the database, so a restart does not start it again.
import { ensureLast, raise } from "../projections.ts";
import type { ChatCtx } from "../projections.ts";

const AGENT_OPENS = 30;
const HOUR = 3_600_000;

/** Counts the chat an agent is about to open, or refuses it. Call it in the same step that makes the chat, so many requests at once can not all get through. */
export function countOpened(ctx: ChatCtx, person: string, code: "validation.bad_input" | "validation.precondition_failed"): (made: string) => void {
  if (ctx.principal.kind !== "agent") return () => {};
  ensureLast(ctx.db);
  const now = ctx.now();
  ctx.db.run("DELETE FROM chat_agent_opened WHERE person = ? AND at <= ?", person, now - HOUR);
  const { n, oldest } = ctx.db.all("SELECT COUNT(*) AS n, MIN(at) AS oldest FROM chat_agent_opened WHERE person = ?", person)[0] as { n: number; oldest: number | null };
  if (n >= AGENT_OPENS) {
    const minutes = Math.max(1, Math.ceil((oldest! + HOUR - now) / 60_000));
    raise(
      ctx,
      code,
      `The agents have opened ${AGENT_OPENS} new chats in the last hour. Do the next job in this chat, or try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`,
      { limit: AGENT_OPENS, retryInMinutes: minutes },
    );
  }
  return (made) => ctx.db.run('INSERT INTO chat_agent_opened ("thread", person, at) VALUES (?, ?, ?)', made, person, now);
}
