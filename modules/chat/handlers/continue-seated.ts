// A thread for some people that carries on in a new thread, with those people in it.
//   continueSeated   threads.continue_from as the product calls it: made first, its people let in after, the line in the chat last
//   replyThread      the thread a reply to a message goes to: the first finished one the asker may write in
import { addMember, askerOf, ensure, membersOf, raise, threadBy, threadOut } from "../projections.ts";
import type { ChatCtx, ThreadRec } from "../projections.ts";
import { beingMade, continueFrom, leaveContinued } from "./continue.ts";
import type { ContinueInput } from "./continue.ts";
import { canSpeak } from "./may-read.ts";
import { dropFamily } from "./purge.ts";
import { syncDoor } from "./reach-door.ts";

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

/** Those who are still active. Somebody suspended or gone stays in the old thread and must not stop the others; the door lets no such person in. Any other answer than "gone" stops the call. */
async function stillHere(ctx: ChatCtx, people: readonly string[]): Promise<string[]> {
  const asked = await Promise.all(
    people.map(async (id) => {
      try {
        const r = (await ctx.call!("access.principals.get", { principal: { kind: "person", id } })) as { principal?: { status?: string } };
        return (r.principal?.status ?? "active") === "active";
      } catch (e) {
        if ((e as { error?: { code?: string } } | null)?.error?.code === "validation.not_found") return false;
        throw e;
      }
    }),
  );
  return people.filter((_, i) => asked[i]);
}

/**
 * Each person of a private thread is let in at the door by name, and the door knows a thread only once the call that made it is done. So the thread is made by a call of its own, with only the asker in it.
 * If its people cannot be let in, it is taken away again: a refused call leaves no thread and no line behind.
 * `reply`: a message has one thread for its replies. When several people reply at once, the first thread that is finished stays and the others step aside for it.
 */
export async function continueSeated(ctx: ChatCtx, input: ContinueInput & { idempotencyKey?: string }, how: { reply?: boolean } = {}) {
  if (madeHere(ctx)) return continueFrom(ctx, input, { alone: true });
  ensure(ctx.db);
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
    try {
      for (const p of active) addMember(ctx, id, p);
      await syncDoor(ctx, id);
    } catch (e) {
      // a call that fails keeps its rows and drops what it announced, so this is marked to be told all the same: the door and search forget the thread too
      const told = { ...ctx, emit: ((n, s, p) => ctx.emit(n, s, p, { afterFailure: true })) as ChatCtx["emit"] };
      await dropFamily(told, { threadId: id });
      throw e;
    }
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
