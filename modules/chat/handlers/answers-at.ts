// threads.answers_at: where an alarm set in a chat would answer if it rang now, for the page that changes its words. The same check as the ring (may-write.ts), so the page can not say something else.
import { channelBy, ensure, threadBy } from "../projections.ts";
import type { ChatCtx } from "../projections.ts";
import { chainOf, peopleIn, rootOf } from "./may-read.ts";
import { mayWrite } from "./may-write.ts";

export type AnswersAt = { newChat: true } | { newChat: false; threadId: string; name?: string; shared: boolean };

export function answersAt(ctx: ChatCtx, i: { threadId: string; agentId: string }): AnswersAt {
  ensure(ctx.db);
  const may = mayWrite(ctx, i);
  // nothing of a chat the answer can not go to is told: not its name, not who is in it
  if (!may.ok) return { newChat: true };
  const t = threadBy(ctx.db, may.threadId)!;
  const root = rootOf(ctx, t);
  // a reply has no name of its own: it is read, and named, where it hangs
  let at = t;
  while (at.title === undefined && at.channelId === undefined && at.parentThreadId !== undefined) at = threadBy(ctx.db, at.parentThreadId) ?? root;
  const channelId = at.channelId ?? root.channelId;
  const channel = channelId === undefined ? null : channelBy(ctx.db, channelId);
  const name = channel ? `#${channel.name}` : at.title;
  // the chat of a task or a run opens to whoever may see the task or run, seat or not
  const owned = chainOf(ctx, t).some((c) => c.scopeType === "task" || c.kind === "run");
  const shared = owned || channel !== null || peopleIn(ctx, t).length >= 2 || peopleIn(ctx, root).length >= 2 || (root.projectId !== undefined && root.reach === "project");
  return { newChat: false, threadId: may.threadId, ...(name !== undefined ? { name } : {}), shared };
}
