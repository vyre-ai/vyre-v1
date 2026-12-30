// The end of a job typed on Home, said on Home: one line with the agent's closing words, which opens the job's thread. This decides what the line says; post.ts writes it in the same step as the answer it
// is about, so a server that stops leaves both or none.
import { owedCards } from "./owed.ts";
import { excerpt } from "../../../lib/md.ts";
import { threadBy } from "../projections.ts";
import type { ChatCtx, MessageRec, ThreadRec } from "../projections.ts";
import { jobResultTold, keepResultTold } from "./home-order.ts";

const WORDS = 240;
/** The options an agent offers to press belong to the thread: on Home they would be buttons that answer nothing. */
const OPTIONS = /```choices[\s\S]*?(?:```|$)/gi;

/** The agent stopped to ask: a card waits for an answer, it offers options, or its last words are a question. */
function asks(ctx: ChatCtx, job: ThreadRec, body: string): boolean {
  if (/```choices/i.test(body) || /\?["”’)*_]*\s*$/.test(body)) return true;
  return waiting(ctx, job).length > 0;
}

const waiting = (ctx: ChatCtx, job: ThreadRec): { type?: unknown }[] =>
  owedCards(ctx.db.all("SELECT type, data FROM chat_block WHERE thread = ? AND state = 'waiting'", job.id) as { type?: unknown }[]);

export interface HomeResult {
  main: ThreadRec;
  lead: "Done" | "Not finished" | "Has a question";
  words: string;
}

/** Undefined: Home is told nothing. `mayName`: whether everyone who reads the main chat may see the job. Once a job is told as done, what is said in its thread later stays there. */
export function homeResult(ctx: ChatCtx, job: ThreadRec, m: MessageRec, mayName: (ctx: ChatCtx, t: ThreadRec, home: ThreadRec) => boolean): HomeResult | undefined {
  const end = ctx.enginePost;
  if (typeof end !== "object" || job.parentThreadId === undefined) return undefined;
  const told = jobResultTold(ctx, job.id);
  if (told === undefined || told === "done" || told === end.as) return undefined;
  const main = threadBy(ctx.db, job.parentThreadId);
  if (!main || !mayName(ctx, job, main)) return undefined;
  const words = excerpt((end.last ?? m.body).replace(OPTIONS, ""), WORDS);
  if (end.as === "done" && asks(ctx, job, m.body)) {
    // the lead stays the same for a plan: the chat draws the card under this line by it (ui/src/v2/room/thread-asks.ts)
    const what = waiting(ctx, job).some((b) => b.type === "plan") ? "plan" : "question";
    return { main, lead: "Has a question", words: words || `This job has a ${what} for you.` };
  }
  keepResultTold(ctx, job.id, end.as);
  return end.as === "failed" ? { main, lead: "Not finished", words: "This job did not finish." } : { main, lead: "Done", words: words || "This job is done." };
}
