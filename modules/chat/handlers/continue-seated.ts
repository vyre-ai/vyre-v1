// A thread for some people that carries on in a new thread, with those people in it.
//   continueSeated   threads.continue_from as the product calls it: made first, its people let in after, the line in the chat last
//   replyThread      the thread a reply to a message goes to: the first finished one the asker may write in
import { addMember, askerOf, ensure, lastMessage, membersOf, raise, threadBy, threadOut } from "../projections.ts";
import type { ChatCtx, ThreadRec } from "../projections.ts";
import { beingMade, continueFrom, leaveContinued, sourceMessage } from "./continue.ts";
import type { ContinueInput } from "./continue.ts";
import { canSpeak } from "./may-read.ts";
import { dropFamily } from "./purge.ts";
import { lineWithoutKeys } from "./pasted.ts";
import { syncDoor } from "./reach-door.ts";
import { stillHere } from "./still-here.ts";

/** The call this file makes for itself: the pipeline names the calling capability and the module that owns it, so nobody outside chat can pass for it. */
const madeHere = (ctx: ChatCtx): boolean =>
  ctx.callerModule === "chat" && (ctx.callerCap === "threads.continue_from" || ctx.callerCap === "chat.thread");

/** The first finished thread under a message that the asker may write in. A private one that keeps them out is not handed over, and not hinted at; one still being made could be taken away again. */
export function replyThread(ctx: ChatCtx, messageId: string): ThreadRec | undefined {
  const rows = ctx.db.all("SELECT id FROM chat_thread WHERE parentMessageId = ? AND deleted_at IS NULL ORDER BY createdAt, id", messageId) as { id: string }[];
  for (const { id } of rows) {
    const t = beingMade.has(id) ? null : threadBy(ctx.db, id);
    if (t !== null && canSpeak(ctx, t)) return t;
  }
  return undefined;
}

/** Lets people into a thread chat made a moment ago. If the door refuses, the thread is taken away again: a refused call leaves no thread behind. One that somebody wrote in already stays, with the people it had. */
export async function seatOrTakeBack(ctx: ChatCtx, id: string, people: readonly string[]): Promise<void> {
  const had = membersOf(ctx.db, id);
  try {
    for (const p of people) addMember(ctx, id, p);
    await syncDoor(ctx, id);
  } catch (e) {
    if (lastMessage(ctx.db, id) !== null) {
      for (const p of people)
        if (!had.includes(p)) ctx.db.run("UPDATE chat_thread_member SET deleted_at = ?, updated_at = ? WHERE thread = ? AND principal = ? AND deleted_at IS NULL", ctx.now(), ctx.now(), id, p);
      throw e;
    }
    // a call that fails keeps its rows and drops what it announced, so this is marked to be told all the same: the door and search forget the thread too
    const told = { ...ctx, emit: ((n, s, p) => ctx.emit(n, s, p, { afterFailure: true })) as ChatCtx["emit"] };
    await dropFamily(told, { threadId: id });
    throw e;
  }
}

/**
 * Each person of a private thread is let in at the door by name, and the door knows a thread only once the call that made it is done. So the thread is made by a call of its own, with only the asker in it.
 * If its people cannot be let in, it is taken away again: a refused call leaves no thread and no line behind.
 * `reply`: a message has one thread for its replies. When several people reply at once, the first thread that is finished stays and the others step aside for it.
 */
export async function continueSeated(ctx: ChatCtx, input: ContinueInput & { idempotencyKey?: string }, how: { reply?: boolean } = {}) {
  if (madeHere(ctx)) return continueFrom(ctx, input, { alone: true });
  ensure(ctx.db);
  // a key typed into the name goes to the person's Vault before the name is kept or handed to the call that makes the thread; only for someone who may carry on from this message
  if (input.title !== undefined) {
    sourceMessage(ctx, input.threadId, input.messageId);
    const title = await lineWithoutKeys(ctx, input.title);
    if (title !== input.title) return continueSeated(ctx, { ...input, title }, how);
  }
  const source = threadBy(ctx.db, input.threadId);
  const asker = askerOf(ctx);
  const others =
    source?.projectId !== undefined && source.reach === "people"
      ? membersOf(ctx.db, source.id).filter((p) => p.startsWith("usr_") && p !== asker)
      : [];
  if (!ctx.call || source === null || others.length === 0) return continueFrom(ctx, input);
  const active = await stillHere(ctx, others);
  const { idempotencyKey, ...rest } = input;
  const make = async (key: string): Promise<string> =>
    String(((await ctx.call!("threads.continue_from", { ...rest, idempotencyKey: key })) as Awaited<ReturnType<typeof continueFrom>>).thread.threadId);
  // asked again after a stop half way: the same thread comes back. One that was taken away after a refusal is made anew
  let id = await make(idempotencyKey === undefined ? globalThis.crypto.randomUUID() : `${idempotencyKey}:thread`);
  if (threadBy(ctx.db, id) === null) id = await make(globalThis.crypto.randomUUID());
  beingMade.add(id);
  try {
    await seatOrTakeBack(ctx, id, active);
    // from here to the line nothing waits, so two replies can not both find that they are the first
    const first = how.reply ? replyThread(ctx, input.messageId) : undefined;
    if (first !== undefined) {
      await dropFamily(ctx, { threadId: id });
      return { thread: threadOut(ctx.db, first) };
    }
    const t = threadBy(ctx.db, id);
    if (t === null) raise(ctx, "validation.not_found", "That thread was removed while it was being made.");
    leaveContinued(ctx, source, t);
    return { thread: threadOut(ctx.db, t) };
  } finally {
    beingMade.delete(id);
  }
}
