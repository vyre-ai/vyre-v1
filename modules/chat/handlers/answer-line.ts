// The answer of a finished automation, said by its keeper (2.0, part 18). It may hold what only the owner may read, so it is only ever said where the owner and the keeper are alone.
// Two calls, because the host notes in the chat what the answer was made from before the words are there (host/src/seams/automation-answer.ts). Only the host may make them.
import { lineId } from "../../../lib/line-id.ts";
import { ensure, insertMessage, raise, threadBy, together } from "../projections.ts";
import type { ChatCtx, ThreadRec } from "../projections.ts";
import { mainWith, onlyTheirs } from "./agent-main.ts";
import { deliver } from "./post.ts";
import { keeper } from "./trouble-line.ts";

export interface AnswerFor {
  automationId: string;
  runId: string;
  ownerId: string;
  shared: boolean;
  agentId?: string;
  madeIn?: string;
}
export interface AnswerHome {
  threadId: string;
  agentId: string;
}

const idOf = (runId: string): string => lineId(runId, "answer");
/** Also one its owner has deleted since: it is not said again. */
const wasSaid = (ctx: ChatCtx, runId: string): boolean => ctx.db.all("SELECT 1 FROM chat_message WHERE id = ?", idOf(runId)).length > 0;
const alone = (ctx: ChatCtx, t: ThreadRec, owner: string, agentId: string): boolean =>
  t.closedAt === undefined && ctx.aloneIn?.(owner, t.id) === true && onlyTheirs(ctx.db, t, owner, agentId);

/** Where it goes and who says it: the chat the automation was made in while that is still only theirs, else their main chat. Null: it was said already, or there is nobody to say it. */
export async function answerHome(ctx: ChatCtx, a: AnswerFor): Promise<AnswerHome | null> {
  ensure(ctx.db);
  if (wasSaid(ctx, a.runId)) return null;
  const agent = await keeper(ctx, { ...a, name: "" });
  if (!agent) return null;
  const made = a.madeIn === undefined ? null : threadBy(ctx.db, a.madeIn);
  const home = made && alone(ctx, made, a.ownerId, agent.id) ? made : mainWith(ctx, a.ownerId, agent.id, agent.name);
  return { threadId: home.id, agentId: agent.id };
}

/** Says it once, however often it is asked. */
export function answerPost(ctx: ChatCtx, a: AnswerHome & { runId: string; ownerId: string; body: string }): void {
  ensure(ctx.db);
  if (wasSaid(ctx, a.runId)) return;
  const home = threadBy(ctx.db, a.threadId);
  // somebody may have come in since the place was chosen: the next try chooses again
  if (!home || home.closedAt !== undefined || !onlyTheirs(ctx.db, home, a.ownerId, a.agentId)) raise(ctx, "validation.bad_input", "That chat is no longer only theirs.");
  together(ctx, () => {
    const line = insertMessage(ctx, home.id, { id: idOf(a.runId), author: a.agentId, kind: "agent", body: a.body, askedBy: a.ownerId });
    // no copy: the agent has to know its own answer when its owner writes back
    deliver({ ...ctx, actingFor: a.ownerId }, home, line, [], { kind: "agent", id: a.agentId }, { notify: false });
  });
}
