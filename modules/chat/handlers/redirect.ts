// A thread that was folded into another one answers as that one (2.0 threads and data). A phone that has been offline since before a reply chain folded still asks for the old thread by its old id; it gets the parent, with
// the parent's messages, and `foldedInto` says where it went, so it opens the thread and not an empty one.
// Two things keep that from being a way in or a way to lose someone's place:
//   reach      judged on the parent, twice: the chat module's own rule (canSpeak) and the door's view check on the parent for this caller. A grant on the old id alone (a guest shared into just that thread) never reads the parent.
//   offsets    `upto`, `after`, `before` and `unread` count the old thread's sequence, which no longer exists. They are ignored, so a read answers with the newest page of the parent, and a read mark leaves the caller's own place in the parent as it is.
import { askerOf, ensure, raise, threadBy } from "../projections.ts";
import type { ChatCtx } from "../projections.ts";
import { unreadOf } from "./g24a.ts";
import { doorAllows } from "./link.ts";
import { canSpeak } from "./may-read.ts";

/** The reads and the read mark that answer as the parent of a folded thread. */
export const FOLDED_READS = ["chat.messages.list", "threads.get", "threads.mark_read", "chat.catch_up"] as const;
const MAX_HOPS = 4;
/** What a caller says about the old thread's sequence. */
const OLD_OFFSETS = ["upto", "after", "before", "unread"] as const;

type Handler = (ctx: ChatCtx, input: { threadId: string }) => Promise<unknown>;

export function asParent(name: (typeof FOLDED_READS)[number], handler: Handler): Handler {
  return async (ctx, input) => {
    ensure(ctx.db);
    let at = threadBy(ctx.db, input.threadId);
    if (!at || at.foldedInto === undefined) return handler(ctx, input);
    for (let hop = 0; hop < MAX_HOPS && at && at.foldedInto !== undefined; hop++) at = threadBy(ctx.db, at.foldedInto);
    // a parent that is gone, or that this person may not read, is the same plain answer as a thread that never was
    if (!at || at.foldedInto !== undefined || !canSpeak(ctx, at) || !(await doorAllows(ctx, "view", { type: "thread", id: at.id })))
      raise(ctx, "validation.not_found", "That chat does not exist or is not yours.");
    if (name === "threads.mark_read") return { unread: unreadOf(ctx, at.id, askerOf(ctx)), foldedInto: at.id };
    const rest: Record<string, unknown> = { ...input, threadId: at.id };
    for (const k of OLD_OFFSETS) delete rest[k];
    const out = (await handler(ctx, rest as { threadId: string })) as Record<string, unknown>;
    return { ...out, foldedInto: at.id };
  };
}
