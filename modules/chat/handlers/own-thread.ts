// chat.own_thread: a job typed on Home gets a thread of its own. The engine asks this when the agent is about to do its first real act for the message, and holds that act meanwhile.
// The thread, the person's words in it, the line on Home and the note that it is open are saved in one step: a server that stops leaves all of it or nothing, and asking again gives the same thread.
import { isHostOwnService } from "../../../lib/trust.ts";
import { linkReads } from "../../../host/src/seams/answer-reads.ts";
import { addAgent, addMember, ensure, insertMessage, insertThread, messageBy, raise, threadBy, together } from "../projections.ts";
import type { ChatCtx } from "../projections.ts";
import { referenceLine } from "./continue.ts";
import { homeOrder, keepHere, keepJob, leadOf } from "./home-order.ts";
import { deliver } from "./post.ts";
import { emitStarted } from "./thread.ts";

const TITLE = 60;
/** What a job is called until it has a better name: the start of the person's first line. */
export function jobTitle(body: string): string {
  const line = body.split("\n").map((l) => l.replace(/\s+/g, " ").trim()).find((l) => l !== "") ?? "A job";
  const letters = [...line];
  return letters.length > TITLE ? `${letters.slice(0, TITLE - 1).join("").trimEnd()}…` : line;
}

/** `where`: "thread" the job is done in `jobThreadId`; "here" it goes on in the main chat; "gone" the person took the words back, or removed the thread, so nothing is done for them any more. */
export function ownThread(ctx: ChatCtx, input: { threadId: string; messageId: string; stay?: boolean }): { where: "thread" | "here" | "gone"; jobThreadId?: string } {
  ensure(ctx.db);
  if (!isHostOwnService(ctx.principal)) raise(ctx, "permission.no_grant", "Only Vyre asks this.");
  return together(ctx, () => {
    const order = homeOrder(ctx, input.messageId);
    if (order === undefined) return { where: "here" };
    if (order.job !== undefined) return threadBy(ctx.db, order.job) ? { where: "thread", jobThreadId: order.job } : { where: "gone" };
    const m = messageBy(ctx.db, input.messageId);
    const main = threadBy(ctx.db, input.threadId);
    if (!m || !main || m.thread !== main.id) return { where: "gone" };
    if (order.stays) return { where: "here" };
    const lead = leadOf(ctx, main.id);
    // edited since: the agent works from the words as they were first said, so a copy of the new ones would be another order
    if (input.stay === true || m.editedAt !== undefined || lead === undefined || main.projectId !== undefined || main.closedAt !== undefined) {
      keepHere(ctx, m.id);
      return { where: "here" };
    }
    const as: ChatCtx = { ...ctx, actingFor: m.author };
    const t = insertThread(as, { kind: "thread", title: jobTitle(m.body), starter: m.author, parentThreadId: main.id, parentMessageId: m.id, listed: false });
    // what the agent read for the main chat it may use here, so the same people are kept from it
    linkReads(t.id, main.id);
    addMember(as, t.id, m.author, "owner");
    addAgent(as, t.id, {
      agentId: lead.agentId,
      mode: "lead",
      ...(lead.model !== undefined ? { model: lead.model } : {}),
      ...(lead.provider !== undefined ? { provider: lead.provider } : {}),
      ...(lead.plain === true ? { plain: true } : {}),
      ...(lead.effort !== undefined ? { effort: lead.effort } : {}),
      ...(lead.accountRef !== undefined ? { accountRef: lead.accountRef } : {}),
      addedBy: m.author,
    });
    emitStarted(as, t);
    const words = insertMessage(as, t.id, { author: m.author, kind: "text", body: m.body, attachments: m.attachments });
    deliver(as, t, words, [], { kind: "person", id: m.author }, { notify: false, fromHome: { threadId: main.id, messageId: m.id } });
    referenceLine(as, main, "This job has its own thread.", { thread: t, lead: "Working on" });
    keepJob(ctx, m.id, t.id, words.id);
    return { where: "thread", jobThreadId: t.id };
  });
}
