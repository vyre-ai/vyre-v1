// What a question or a plan waits on (DESIGN-chat-system, the rule: every thing waiting on a person is a task). The block in the message is the card; the task is what reaches Needs you, the badges and the
// notifications. The block holds the task's id, a reference, never a copy of its state. Either door decides: the card here, or tasks.act anywhere else, which comes through the same handlers.
import { CARD_ANSWER } from "./post.ts";
import { askerOf, messageBy, patchBlockInMessage } from "../projections.ts";
import type { BlockRec, ChatCtx, ThreadRec } from "../projections.ts";
import { TERMS } from "../../../lib/words/terms.ts";

/** What a stale press hears, here and in tasks.act: somebody decided already. */
export const ALREADY_DECIDED = "Already decided.";

const TITLE_CHARS = 200;
const firstLine = (s: string): string => {
  const l = s.split("\n")[0]!.trim();
  return l.length > TITLE_CHARS ? `${l.slice(0, TITLE_CHARS - 1)}...` : l;
};

/** The person a question or plan waits on: the one whose turn asked it, else the person who started the thread. Nobody when a thread has no person behind it. */
export function personFor(ctx: ChatCtx, t: ThreadRec): string | undefined {
  for (const id of [askerOf(ctx), t.starter]) if (id?.startsWith("usr_")) return id;
  return undefined;
}

const ANSWER_OR_LATER = [
  { key: "answer", label: "Answer", note: "required" },
  { key: "dismiss", label: TERMS.later.screen, note: "optional" },
];
/** A plan keeps the Approve task's own keys, with a plan's own words. */
const PLAN_ANSWERS = [
  { key: "approve", label: TERMS.planYes.screen, note: "optional" },
  { key: "reject", label: TERMS.planNo.screen, note: "required" },
];

export interface Ask {
  kind: "answer" | "approve";
  blockId: string;
  planId?: string;
  block: { type: string; data: unknown };
  title: string;
  summary: string;
}

/**
 * Open the task of a question or plan, before the card is written so the card can name it. A failure leaves a card that still works in its chat: the question is asked either way, and the reason goes to the log.
 * An Answer takes words or a pick, never a bare press; Not now only takes it off the list. A plan has its own two words.
 */
export async function openAsk(ctx: ChatCtx, t: ThreadRec, a: Ask): Promise<string | undefined> {
  return openAskFor(ctx, t, personFor(ctx, t), a);
}

/**
 * The same task for a named person (the sign-in card, rc.44: a card in a chat nobody is reading, a routine at 03:00, must still reach the people who may take that computer over, so each of them gets the task and
 * its notification). Every task of one block carries the block's id, so answering any of them answers the question and closes the others (tasks resume.ts, act.ts decideInChat).
 */
export async function openAskFor(
  ctx: ChatCtx,
  t: ThreadRec,
  person: string | undefined,
  a: Ask,
  key = `ask:${a.blockId}`,
): Promise<string | undefined> {
  if (!person || !ctx.call) return undefined;
  try {
    const made = (await ctx.call("tasks.create", {
      kind: a.kind,
      title: firstLine(a.title),
      summary: a.summary,
      assigned: { kind: "person", id: person },
      source: { kind: "chat", id: t.id },
      blocks: [{ type: a.block.type, v: 1, data: a.block.data }],
      notes: { "chat.block": a.blockId, ...(a.planId !== undefined ? { "chat.plan": a.planId } : {}) },
      ...(a.kind === "answer" ? { actions: ANSWER_OR_LATER } : a.planId !== undefined ? { actions: PLAN_ANSWERS } : {}),
      idempotencyKey: key,
    })) as { task?: { id?: string } };
    return made.task?.id;
  } catch (e) {
    ctx.log.warn("a question or plan has no task, so it shows only in its chat", {
      threadId: t.id,
      blockId: a.blockId,
      error: e instanceof Error ? e.message : String(e),
    });
    return undefined;
  }
}

/** The agent that asked hears what was decided as the person's own message, naming it: the ordinary way an agent is told something, on the same account as any reply. It is the one wake, from every door. */
export async function tellAgent(
  ctx: ChatCtx,
  t: ThreadRec,
  block: Pick<BlockRec, "id" | "message">,
  body: string,
  /** The person's own words are in this message (a note with a plan sent back), so it stays in the chat. */ ownWords = false,
): Promise<void> {
  if (!ctx.call) return;
  const author = messageBy(ctx.db, block.message)?.author;
  try {
    const said = (await ctx.call("chat.post", {
      threadId: t.id,
      body,
      ...(author?.startsWith("agt_") ? { mentions: [{ kind: "agent", id: author }] } : {}),
      idempotencyKey: `answer_${block.id}`,
    })) as { message?: { messageId?: string } } | undefined;
    // the card names the message its answer went out in: the line stands in the person's name, and nothing else tells it from new words of theirs
    const answerMessageId = said?.message?.messageId;
    const sent = answerMessageId === undefined || ownWords ? undefined : messageBy(ctx.db, answerMessageId);
    if (sent && !sent.blocks.some((b) => b["type"] === CARD_ANSWER))
      ctx.db.run("UPDATE chat_message SET blocks = ? WHERE id = ?", JSON.stringify([...sent.blocks, { type: CARD_ANSWER, v: 1, id: `${block.id}_echo`, data: { blockId: block.id }, state: "done", traceId: ctx.trace.traceId }]), sent.id);
    if (answerMessageId !== undefined)
      patchBlockInMessage(ctx.db, block.message, block.id, (b) => ({ ...b, data: { answeredAt: ctx.now(), ...(b["data"] as Record<string, unknown>), answerMessageId } }));
  } catch (e) {
    ctx.log.warn("the agent could not be told what was decided", {
      threadId: t.id,
      blockId: block.id,
      error: e instanceof Error ? e.message : String(e),
    });
  }
}
