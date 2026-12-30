// The threads of a person's chat with an agent (29 Dec 2026): everything else they have with that agent alone, older chats included, for threads.list_with_state. Nothing is moved or marked: this only picks rows.
// A thread is never readable by more people than the chat it stands beside, so a chat that anyone else is or ever was in, person or agent, is not one.
import { askerOf, ensure, raise, refuseUnseenAgents } from "../projections.ts";
import type { ChatCtx } from "../projections.ts";
import { archivedIds } from "./archive-state.ts";
import { NEVER_OTHERS, theirMain } from "./agent-main.ts";

export interface AgentThreads {
  where: string[];
  args: unknown[];
  /** The one chat these stand beside, when the person has one: it is not among them. */
  main: string | null;
  putAway: Set<string>;
}

export async function agentThreads(ctx: ChatCtx, agentId: string): Promise<AgentThreads> {
  const person = askerOf(ctx);
  if (ctx.principal.kind !== "person" || !person.startsWith("usr_"))
    raise(ctx, "validation.precondition_failed", "Only a person lists the threads of their own chat with an agent.");
  await refuseUnseenAgents(ctx, [agentId]);
  ensure(ctx.db);
  const main = theirMain(ctx, person, agentId);
  return {
    main,
    putAway: archivedIds(ctx, person),
    // a job split off the chat (a helper, or a job the person asked for there: both unlisted) is its thread too; everything else is a loose chat that is only theirs and the agent's
    where: [
      `((t.listed = 1 AND t.kind = 'chat' AND t.channelId IS NULL AND t.recordId IS NULL AND t.projectId IS NULL AND (t.scopeType IS NULL OR t.scopeType = 'imported_session'))
        OR (t.kind IN ('helper', 'thread') AND t.parentThreadId = ?))`,
      "t.id IN (SELECT thread FROM chat_thread_agent WHERE agentId = ? AND deleted_at IS NULL)",
      "t.id IN (SELECT thread FROM chat_thread_member WHERE principal = ? AND deleted_at IS NULL)",
      NEVER_OTHERS,
      ...(main === null ? [] : ["t.id != ?"]),
    ],
    args: [main, agentId, person, person, agentId, agentId, ...(main === null ? [] : [main])],
  };
}
