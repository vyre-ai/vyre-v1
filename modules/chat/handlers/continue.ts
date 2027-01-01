// A thread that carries on from a message of another one (2.0 threads and data, slices T2 and T6).
//   referenceLine      one quiet line in a thread; when it is about another thread it carries a card that opens it
//   maySayItsName      whether everyone who reads a chat may also see a thread, so a line there may name it and open it
//   leaveContinued     the line left in the source thread that says where the talk went on
//   leaveChannelLine   the same for a chat that was made into a channel
//   sourceMessage      the message a new thread continues from, when the caller may speak in its thread
//   continueFrom       threads.continue_from: a new thread in the project of the source, a reference both ways, nothing copied
// The source keeps its messages and its people. The new thread names the message in parentThreadId and parentMessageId, and that is a reference, never a way in.
import { addAgent, addMember, agentsOf, askerOf, ensure, insertMessage, insertThread, membersOf, mintId, raise, threadBy, threadOut, together } from "../projections.ts";
import { countOpened } from "./agent-opens.ts";
import type { ChatCtx, MessageRec, ThreadRec } from "../projections.ts";
import { startsWith } from "../../../host/src/seams/answer-reads.ts";
import { messageAsMe } from "./floor.ts";
import type { CardData } from "./link-card.ts";
import { deliver } from "./post.ts";
import { canSpeak } from "./may-read.ts";
import { CHANNEL_LINE } from "./reach-attach.ts";

const MAX_TITLE = 200;

/** One system line in the source thread, posted without notifying anyone. It can hold a title, which is outside text: it is never the words of the person who pressed, and it wakes no agent. `about` is the thread the line opens: give it only when maySayItsName says yes. */
export function referenceLine(ctx: ChatCtx, source: ThreadRec, body: string, about?: { thread: ThreadRec; lead: string; name?: string }): MessageRec {
  const card: CardData | undefined = about && {
    icon: "thread",
    lead: about.lead,
    title: about.name ?? about.thread.title ?? "A thread",
    target: { type: "thread", id: about.thread.id },
  };
  const line = together(ctx, () => {
    const line = insertMessage(ctx, source.id, {
      author: ctx.principal.id,
      kind: "system",
      body,
      ...(card
        ? { blocks: [{ type: "link_card", v: 1, id: mintId("blk", ctx.now()), data: card, state: "done" as const, traceId: ctx.trace.traceId }] }
        : {}),
    });
    deliver(ctx, source, line, [], { kind: ctx.principal.kind, id: ctx.principal.id }, { notify: false });
    return line;
  });
  return line;
}

/** A line that names a thread is written only where everyone reading may see the thread. */
export function maySayItsName(ctx: ChatCtx, t: ThreadRec, home: ThreadRec): boolean {
  // a channel, and a chat open to a project, is read by more than the people seated in it: only a thread open to that project is named there
  if (home.kind === "channel" || (home.projectId !== undefined && home.reach !== "people"))
    return t.projectId !== undefined && t.projectId === home.projectId && t.reach !== "people";
  const inIt = new Set(membersOf(ctx.db, t.id));
  return membersOf(ctx.db, home.id).every((m) => !m.startsWith("usr_") || inIt.has(m));
}

/** The message and the thread it is in, for someone who may speak there. Anything else is the same plain "not found". */
export function sourceMessage(
  ctx: ChatCtx,
  threadId: string,
  messageId: string,
): { thread: ThreadRec; message: MessageRec } {
  const thread = threadBy(ctx.db, threadId);
  const message = messageAsMe(ctx, messageId);
  if (!thread || !message || message.thread !== thread.id || !canSpeak(ctx, thread))
    raise(ctx, "validation.not_found", "That message does not exist or is not yours to continue from.");
  return { thread, message };
}

export function cleanTitle(ctx: ChatCtx, raw: string | undefined): string | undefined {
  const title = raw?.trim().replace(/\s+/g, " ");
  if (title === undefined || title === "") return undefined;
  if (title.length > MAX_TITLE) raise(ctx, "validation.bad_input", `A name can be at most ${MAX_TITLE} characters.`);
  return title;
}

/** The line left behind in the source, once the new thread has its people. The title is outside text and goes in as text; a thread not everyone there may read is neither named nor linked. */
export function leaveContinued(ctx: ChatCtx, source: ThreadRec, t: ThreadRec): void {
  const open = maySayItsName(ctx, t, source);
  const where = open && t.title !== undefined ? t.title : "a new thread";
  referenceLine(ctx, source, `The talk carries on in ${where}.`, open ? { thread: t, lead: "Carries on in" } : undefined);
}

/** The line left in a chat that was made into a channel. Neither the words nor the kept card name the channel: who reads this chat later may not be in it. attachReach puts the name on the card for who may go in. */
export function leaveChannelLine(ctx: ChatCtx, source: ThreadRec, channel: ThreadRec): void {
  referenceLine(ctx, source, "This talk carries on in a channel.", { thread: channel, lead: CHANNEL_LINE.lead, name: CHANNEL_LINE.title });
}

export interface ContinueInput {
  threadId: string;
  messageId: string;
  title?: string;
  reach?: "project" | "people";
}

/** Threads that are still being made: their people are not all let in yet, and a refusal takes them away again. Nobody is sent to one (continue-seated.ts). */
export const beingMade = new Set<string>();

/** `alone`: only the asker is in the new thread and no line is left; the caller lets the others in and leaves it (continue-seated.ts). */
export async function continueFrom(ctx: ChatCtx, input: ContinueInput, how: { alone?: boolean } = {}) {
  ensure(ctx.db);
  const { thread: source, message } = sourceMessage(ctx, input.threadId, input.messageId);
  const asker = askerOf(ctx);
  const title = cleanTitle(ctx, input.title);
  if (input.reach === "people" && source.projectId === undefined)
    raise(ctx, "validation.bad_input", "Only a thread of a project can be narrowed to some people.");
  const inProject = source.projectId !== undefined;
  // a continuation is never wider than what it carries on from: a thread narrowed to some people continues among them, and cannot be opened by the person who continues it
  const narrowed = inProject && source.reach === "people";
  if (narrowed && input.reach === "project")
    raise(ctx, "validation.bad_input", "This thread is only for some people, so what carries on from it is too.");
  const reach = narrowed ? "people" : inProject ? (input.reach ?? "project") : undefined;
  const t = together(ctx, () => {
    const opened = countOpened(ctx, asker, "validation.bad_input");
    const t = insertThread(ctx, {
      kind: "chat",
      title,
      starter: asker,
      parentThreadId: source.id,
      parentMessageId: message.id,
      listed: true,
      projectId: source.projectId,
      reach,
      recordId: inProject ? source.recordId : undefined,
    });
    // its agents are handed the message it carries on from
    opened(t.id);
    startsWith(source.id, t.id);
    if (how.alone) beingMade.add(t.id);
    if (asker.startsWith("usr_")) addMember(ctx, t.id, asker, "owner");
    // a narrowed source carries its people with it (they could read what it carries on from); an open one does not copy anyone in
    if (narrowed && !how.alone) for (const p of membersOf(ctx.db, source.id)) if (p.startsWith("usr_")) addMember(ctx, t.id, p);
    // the agents of the source carry on in it as they were
    for (const a of agentsOf(ctx.db, source.id))
      addAgent(ctx, t.id, {
        agentId: a.agentId,
        mode: a.mode,
        ...(a.model !== undefined ? { model: a.model } : {}),
        ...(a.provider !== undefined ? { provider: a.provider } : {}),
        ...(a.plain === true ? { plain: true } : {}),
        ...(a.effort !== undefined ? { effort: a.effort } : {}),
        ...(a.accountRef !== undefined ? { accountRef: a.accountRef } : {}),
        addedBy: asker,
      });
    if (!how.alone) leaveContinued(ctx, source, t);
    ctx.emit("thread.started", t.id, {
      threadId: t.id,
      kind: t.kind,
      starter: asker,
      parentThreadId: source.id,
      ...(t.projectId !== undefined ? { projectId: t.projectId } : {}),
      ...(t.projectId !== undefined ? { reach: t.reach } : {}),
    });
    return t;
  });
  return { thread: threadOut(ctx.db, t) };
}
