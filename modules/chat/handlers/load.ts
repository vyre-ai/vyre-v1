// The thread a handler works on: found and checked for the caller (load), written (touch) and given back (out).
import { ensure, raise, threadBy, threadOut } from "../projections.ts";
import type { ChatCtx, ThreadRec } from "../projections.ts";
import { canSpeak, mayGovernChannel, mayLetSelfIn } from "./may-read.ts";

/** The thread, or "not found" when it does not exist or is a private chat of other people. */
export function load(ctx: ChatCtx, threadId: string, o: { govern?: boolean; lettingIn?: string } = {}): ThreadRec {
  ensure(ctx.db);
  const t = threadBy(ctx.db, threadId);
  // managing a channel (adding or removing people) reaches its main thread only, and nothing in it to read. The owner of the company may let themselves in, and nobody else (may-read.ts)
  const governing =
    o.govern === true &&
    t !== null &&
    t.kind === "channel" &&
    t.channelId !== undefined &&
    (mayGovernChannel(ctx, t.channelId) || (o.lettingIn === ctx.principal.id && mayLetSelfIn(ctx)));
  if (!t || (!canSpeak(ctx, t) && !governing))
    raise(ctx, "validation.not_found", "That chat does not exist or is not yours.");
  return t;
}

export const out = (ctx: ChatCtx, id: string) => ({ thread: threadOut(ctx.db, threadBy(ctx.db, id)!) });
export const touch = (ctx: ChatCtx, id: string, set: string, ...args: unknown[]): void => {
  ctx.db.run(
    `UPDATE chat_thread SET ${set}, version = version + 1, updated_at = ? WHERE id = ?`,
    ...args,
    ctx.now(),
    id,
  );
};
