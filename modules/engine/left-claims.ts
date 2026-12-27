// Work in line in a chat that a stopped server had claimed. The claim (the thread's lease) stays for some seconds after that server is gone, and nothing starts in the chat until then: not at the one look
// after a start, and not for a message that arrives meanwhile. So these chats are looked at again until the claim is over. A server that ends its work takes its claim away, so a claim beside work that
// nobody runs is either very new or left behind; recover() tells the two apart and leaves a live one alone.
import type { TurnEngine } from "../../agent/src/turn-engine/engine.ts";
import type { EngineCtx } from "./projections.ts";
import { recoverStale } from "./runtime.ts";

export async function recoverClaimed(ctx: Pick<EngineCtx, "db">, engine: TurnEngine): Promise<void> {
  const left = ctx.db.all(
    `SELECT l.thread_id FROM engine_thread_lease l
      WHERE EXISTS (SELECT 1 FROM engine_thread_queue q WHERE q.thread_id = l.thread_id AND q.state = 'queued')
        AND NOT EXISTS (SELECT 1 FROM engine_thread_queue q WHERE q.thread_id = l.thread_id AND q.state IN ('running', 'stopping'))`,
  ) as Array<{ thread_id: string }>;
  for (const { thread_id: threadId } of left) await recoverStale(ctx, engine, ["queued"], threadId);
}
