// Which messages may become a job with a thread of its own: words a person typed on Home, noted at the moment they are said. Nothing else writes here, so words from a mail, a page or a file never can.
import { isGoAhead } from "../../../lib/asked.ts";
import { agentsOf } from "../projections.ts";
import type { ChatCtx, MessageRec, ThreadRec } from "../projections.ts";
import type { Mention } from "./post.ts";

export interface HomeOrder {
  job?: string;
  stays: boolean;
}

/** The one agent that leads this chat, or none. */
export const leadOf = (ctx: ChatCtx, thread: string): ReturnType<typeof agentsOf>[number] | undefined =>
  agentsOf(ctx.db, thread).find((a) => a.mode === "lead");

/** Notes the message. A plain go-ahead belongs to the talk it answers, a call to another agent is for that agent, and a thread of a project is the place for its work already: those stay where they were said. */
export function markHomeOrder(ctx: ChatCtx, thread: ThreadRec, m: MessageRec, mentions: readonly Mention[]): boolean {
  const lead = leadOf(ctx, thread.id);
  if (lead === undefined || thread.projectId !== undefined || isGoAhead(m.body)) return false;
  if (mentions.some((x) => x.kind === "agent" && x.id !== lead.agentId)) return false;
  ctx.db.run("INSERT OR IGNORE INTO chat_home_order (message) VALUES (?)", m.id);
  return true;
}

export function homeOrder(ctx: ChatCtx, message: string): HomeOrder | undefined {
  const r = ctx.db.all("SELECT job, stays FROM chat_home_order WHERE message = ?", message)[0] as { job: string | null; stays: number } | undefined;
  return r && { ...(r.job === null ? {} : { job: r.job }), stays: Number(r.stays) === 1 };
}

export const keepJob = (ctx: ChatCtx, message: string, job: string, words: string): void =>
  void ctx.db.run("UPDATE chat_home_order SET job = ?, words = ? WHERE message = ?", job, words, message);
/** The message that gave the order: the one on Home, for the copy of it in the job's thread. */
export const orderedBy = (ctx: ChatCtx, thread: string, message: string): string =>
  (ctx.db.all("SELECT message FROM chat_home_order WHERE job = ? AND words = ?", thread, message)[0] as { message: string } | undefined)?.message ?? message;
/** How the end of this job was said on Home: null not yet, undefined when the thread is no job from Home. */
export const jobResultTold = (ctx: ChatCtx, job: string): string | null | undefined =>
  (ctx.db.all("SELECT told FROM chat_home_order WHERE job = ?", job)[0] as { told: string | null } | undefined)?.told;
export const keepResultTold = (ctx: ChatCtx, job: string, told: "done" | "failed"): void =>
  void ctx.db.run("UPDATE chat_home_order SET told = ? WHERE job = ?", told, job);
export const keepHere = (ctx: ChatCtx, message: string): void =>
  void ctx.db.run("UPDATE chat_home_order SET stays = 1 WHERE message = ? AND job IS NULL", message);
