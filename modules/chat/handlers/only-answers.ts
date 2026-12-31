// A message that only answers what an agent asked: a plain Yes, or the answer on its card. The words it agrees to are the agent's, so where outside words ever came in, the answer is no order of the
// person's: the usual card still comes, with who gets it and what it says (lead's ruling, 26 Dec). In a chat with nothing from outside it stays the person's own order.
import { isGoAhead } from "../../../lib/asked.ts";
import { chatsAbove } from "../projections.ts";
import type { ChatCtx, ThreadRec } from "../projections.ts";

/** Whether this answer has to be read as the agent's words. Read from the chat and every chat above it. What cannot be told counts as outside. */
export async function answersOutsideWords(ctx: ChatCtx, thread: ThreadRec, body: string, card: boolean): Promise<boolean> {
  if (!card && !isGoAhead(body)) return false;
  return outsideIn(ctx, thread);
}

/** Whether words from outside ever came into this chat or a chat above it. */
export async function outsideIn(ctx: ChatCtx, thread: ThreadRec): Promise<boolean> {
  const ids = chatsAbove(ctx.db, thread);
  if (ids === undefined || !ctx.call) return true;
  try {
    return ((await ctx.call("gate.text.outside", { ids })) as { outside: string[] }).outside.length > 0;
  } catch (e) {
    ctx.log.warn("whether outside words came into this chat could not be read, so the answer skips no card", {
      threadId: thread.id,
      error: e instanceof Error ? e.message : String(e),
    });
    return true;
  }
}
