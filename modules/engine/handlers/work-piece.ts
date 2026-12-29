// Which work belongs together, for the work beside a chat (work-view.ts). A piece starts with the message a person wrote when nothing was going on and nothing was open, and holds everything until such a message
// comes again: a message written while somebody works, or while a question is open, belongs to the same piece. The questions are found here too, because an open one keeps a piece going.
import type { EngineCtx } from "../projections.ts";
import { num, optStr, rows, str } from "./extra/util.ts";
import type { Row } from "./extra/util.ts";

export interface Span {
  from: number;
  /** Absent while it goes on. */
  to?: number;
}
export interface Question extends Span {
  agentId: string;
  text: string;
  messageId: string;
  /** A card has these; a question in plain words has not. */
  blockId?: string;
  taskId?: string;
  /** Set when the card asks for a sign-in or offers a command to run. */
  card?: { kind: string; site?: string };
  /** The message that told the agent the answer: it stands in the person's name, but is no new request. */
  answerId?: string;
}
interface Block {
  type?: string;
  id?: string;
  state?: string;
  data?: Record<string, unknown>;
}
interface Message {
  messageId: string;
  threadSeq: number;
  author?: { kind?: string; id?: string };
  body?: string;
  blocks?: Block[];
  createdAt: number;
}

const PAGE = 200;
/** A chat this long without the start of its work is not read to the end: the answer is then "not known". */
const PAGES = 10;
/** Messages read before the start of the work: a question asked just before it may still be open. */
const BEFORE = 30;
/** Older messages than these are not tried as the start. */
const TRIES = 25;
/** An answer closes its card a moment before the work goes on. */
const ANSWERED = 2000;

const goesOn = (s: Span, at: number): boolean => s.to === undefined || s.to > at;
/** Is this open at that moment? */
export const openAt = (s: Span, at: number): boolean => s.from <= at && goesOn(s, at);

/** The question an answer in plain words ends with: the last one in its last paragraph. A wrong "not done" does less harm than a wrong "done". One in quotes that the text goes on after, or in a link, asks nobody. */
export function askedIn(body: string): string | undefined {
  const last = body.trim().split(/\n\s*\n/).at(-1) ?? "";
  const found = last.match(/[^.!?\n]*\?(?:[*_~)\]]*(?=\s)|[\s*_`~"')\]]*$)/g)?.at(-1);
  return found?.replace(/[*_`~]/g, "").trim();
}

function cardsOf(m: Message): Question[] {
  return (m.blocks ?? []).flatMap((b) => {
    if (b.type !== "question" && b.type !== "plan") return [];
    const d = b.data ?? {};
    if (d["offer"] === true) return []; // an offer is not work that waits for anyone
    const taskId = optStr(d["taskId"]);
    const answerId = optStr(d["answerMessageId"]);
    const c = (d["card"] ?? {}) as Record<string, unknown>;
    const kind = optStr(c["kind"]);
    const site = optStr(c["site"]);
    // a card that was taken back keeps no time: it counts as closed from the start
    const to = b.state === "waiting" ? {} : { to: typeof d["answeredAt"] === "number" ? d["answeredAt"] : m.createdAt };
    return [{ from: m.createdAt, ...to, agentId: str(m.author?.id), text: str(d["prompt"] ?? d["title"]), messageId: m.messageId, ...(b.id === undefined ? {} : { blockId: b.id }), ...(taskId ? { taskId } : {}), ...(kind ? { card: { kind, ...(site ? { site } : {}) } } : {}), ...(answerId ? { answerId } : {}) }];
  });
}

/** The questions of these messages, each from when it was asked to when it was answered. One in plain words is answered when a person writes to that agent, or when the agent itself writes again. */
export function questionsOf(messages: readonly Message[], queue: readonly Row[]): Question[] {
  const out: Question[] = [];
  const asking = new Map<string, Question>();
  const written = [...messages].sort((a, b) => a.createdAt - b.createdAt || a.threadSeq - b.threadSeq);
  for (const m of written) {
    if (m.author?.kind !== "agent") continue;
    const agentId = str(m.author.id);
    out.push(...cardsOf(m));
    const body = (m.body ?? "").trim();
    if (body === "") continue;
    const before = asking.get(agentId);
    if (before && before.to === undefined) before.to = m.createdAt;
    asking.delete(agentId);
    // a message that another agent was woken for asks that agent, not a person
    const text = askedIn(body);
    if (text === undefined || queue.some((q) => q["message_id"] === m.messageId)) continue;
    const answered = queue
      .filter((q) => str(q["agent_id"]) === agentId && str(q["from_principal"]).startsWith("usr_") && num(q["routine"]) === 0 && num(q["enqueued_at"]) >= m.createdAt)
      .map((q) => num(q["enqueued_at"]));
    const q: Question = { from: m.createdAt, ...(answered.length ? { to: Math.min(...answered) } : {}), agentId, text, messageId: m.messageId };
    asking.set(agentId, q);
    out.push(q);
  }
  return out;
}

/** The rows of these that a person wrote themselves. Which messages were typed is kept for a week; before that, who sent it says enough. */
export function byHand(ctx: EngineCtx, threadId: string, queue: readonly Row[]): Row[] {
  const typed = new Set(rows(ctx, "SELECT message_id FROM engine_typed_message WHERE thread_id = ?", threadId).map((r) => str(r["message_id"])));
  const own = queue.filter((q) => typed.has(str(q["message_id"])));
  return own.length ? own : queue.filter((q) => q["message_id"] !== null && num(q["routine"]) === 0 && str(q["from_principal"]).startsWith("usr_"));
}

/** When each message that can start a piece was written, newest first. What was dropped before anybody read it starts nothing. */
function starts(ctx: EngineCtx, threadId: string, queue: readonly Row[], begun: ReadonlySet<number>, at: number): number[] {
  const asked = queue.filter(
    (q) => num(q["routine"]) === 0 && num(q["enqueued_at"]) <= at && q["message_id"] !== null && !(q["state"] === "cancelled" && !begun.has(num(q["qseq"])) && !q["stop_reason"]),
  );
  const first = new Map<string, number>();
  for (const q of byHand(ctx, threadId, asked)) {
    const id = str(q["message_id"]);
    first.set(id, Math.min(first.get(id) ?? Infinity, num(q["sent_at"])));
  }
  return [...first.values()].sort((a, b) => b - a);
}

const during = (s: Span, t: number, slack = 0): boolean => s.from < t && (s.to === undefined || s.to + slack >= t);

function startOf(tries: readonly number[], work: readonly Span[], questions: readonly Question[]): number | undefined {
  const some = tries.slice(0, TRIES);
  const free = some.find((t) => !work.some((s) => during(s, t)) && !questions.some((q) => during(q, t, ANSWERED)));
  if (free !== undefined || some.length > 0) return free ?? some.at(-1);
  // nobody wrote (an automation, an agent that woke by itself): the last stretch of work without a gap
  let from = work.reduce<number | undefined>((m, s) => (m === undefined || s.from > m ? s.from : m), undefined);
  for (let moved = from !== undefined; moved; ) {
    const earlier = work.filter((s) => during(s, from!)).map((s) => s.from);
    moved = earlier.length > 0;
    if (moved) from = Math.min(...earlier);
  }
  return from;
}

export interface Piece {
  /** Absent when no work was asked for here. */
  start?: number;
  questions: Question[];
  /** The messages could not be read, or not far enough back: whether a question is open is not known. */
  unread: boolean;
}

/** The piece of work at a moment. `work` is what went on when, `queue` every row of the chat's queue with when its message was written (`sent_at`), `begun` the rows a turn was made for. */
export async function pieceAt(ctx: EngineCtx, o: { threadId: string; at: number; work: readonly Span[]; queue: readonly Row[]; begun: ReadonlySet<number> }): Promise<Piece> {
  const tries = starts(ctx, o.threadId, o.queue, o.begun, o.at);
  const messages: Message[] = [];
  let before: number | undefined;
  for (let page = 0; page < PAGES; page += 1) {
    let got: { messages: Message[]; hasMore: boolean };
    try {
      got = (await ctx.call("chat.messages.list", { threadId: o.threadId, limit: PAGE, ...(before === undefined ? {} : { before }) })) as typeof got;
    } catch (e) {
      ctx.log.warn("work beside the chat: the messages could not be read", { threadId: o.threadId, error: e instanceof Error ? e.message : String(e) });
      break;
    }
    messages.push(...got.messages);
    const questions = questionsOf(messages.filter((m) => m.createdAt <= o.at), o.queue);
    const start = startOf(tries, o.work, questions);
    const older = start === undefined ? 0 : messages.filter((m) => m.createdAt < start).length;
    if (!got.hasMore || got.messages.length === 0 || older >= BEFORE) return { ...(start === undefined ? {} : { start }), questions, unread: false };
    before = Math.min(...got.messages.map((m) => m.threadSeq));
  }
  const questions = questionsOf(messages.filter((m) => m.createdAt <= o.at), o.queue);
  const start = startOf(tries, o.work, questions);
  return { ...(start === undefined ? {} : { start }), questions, unread: true };
}
