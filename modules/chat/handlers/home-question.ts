// What a message typed on Home does to the talk (team/v1/think/home.md). It starts a new talk, except when it answers a question the agent is waiting on, which Home shows above its box before the send. What the person saw is what happens.
import { askerOf, ensure, lastMessages, raise } from "../projections.ts";
import type { ChatCtx, MessageRec } from "../projections.ts";
import { mainNow } from "./agent-main.ts";
import { asksFresh, isLine, startFresh } from "./fresh-context.ts";
import { sealedBy } from "./private-store.ts";

/** Words this close to the person\x27s own last ones are the same thought, not a new talk. */
const TOGETHER_MS = 60_000;
/** A question mark at the end, also behind closing quotes, brackets or emphasis. */
const ASKS = /\?["\x27\u201d\u2019)\]*_\s]*$/;
const SHOWN = 200;

const talkSoFar = (ctx: ChatCtx, threadId: string): MessageRec[] =>
  lastMessages(ctx.db, threadId, 50).filter((m) => (m.kind !== "system" && m.kind !== "quiet") || isLine(m.body));

/** The last sentence of the message, the one that asks, without its markdown marks. */
function asked(body: string): string {
  const line = body.trim().split("\n").filter((l) => l.trim() !== "").pop() ?? "";
  const plain = line.replace(/[*_`#>]/g, "").trim();
  const sentence = plain.split(/(?<=[.!?])\s+/).pop() ?? plain;
  return sentence.length > SHOWN ? `${sentence.slice(0, SHOWN - 3)}...` : sentence;
}

/** The question the talk of now ends on: the last thing said is the agent asking. */
export function openQuestion(ctx: ChatCtx, threadId: string): { messageId: string; text: string } | null {
  if (sealedBy(ctx.db, threadId) !== null) return null;
  const last = talkSoFar(ctx, threadId).at(-1);
  return last?.kind === "agent" && ASKS.test(last.body) ? { messageId: last.id, text: asked(last.body) } : null;
}

/** Draws the line for a new talk where one belongs. Call inside together(). */
export function newTalkFromHome(ctx: ChatCtx, threadId: string, person: string, agentName: string, body: string, answering?: string): void {
  if (!asksFresh(body)) {
    const open = openQuestion(ctx, threadId);
    if (answering !== undefined && open?.messageId === answering) return;
    const mine = talkSoFar(ctx, threadId).filter((m) => m.kind === "text" && m.author === person).at(-1);
    // a chat the person never wrote in has no older talk of theirs: the agent\x27s greeting stays as it is
    // while a question is open, only saying it is the answer keeps the words with it: put away on screen, they start something new
    if (!mine || (!open && ctx.now() - mine.createdAt < TOGETHER_MS)) return;
  }
  startFresh(ctx, threadId, person, agentName);
}

/** chat.home_question: what Home shows above its box. It never makes a chat. */
export async function homeQuestion(ctx: ChatCtx) {
  const person = askerOf(ctx);
  if (ctx.principal.kind !== "person" || !person.startsWith("usr_"))
    raise(ctx, "validation.precondition_failed", "Only a person has their own Assistant.");
  ensure(ctx.db);
  const { agentId } = (await ctx.call!("agents.assistant_of", { personId: person })) as { agentId?: string };
  const chat = agentId ? mainNow(ctx, person, agentId) : null;
  const question = chat ? openQuestion(ctx, chat.id) : null;
  if (!agentId || !chat || !question) return {};
  const got = (await ctx.call!("agents.get", { agentId })) as { agent?: { name?: string } };
  return { question: { ...question, agentName: got.agent?.name?.trim() || "Assistant" } };
}
