// @reads /modules/chat/migrations/0001_chat.sql
// Taking an agent out of a channel takes it out everywhere in that channel: the main thread and every thread under it, older ones too (lead, 23 Dec). What a thread gave it is taken back first,
// and if that cannot be done it stays everywhere. Put back into the channel, it is not back in the old threads until somebody names it there. One that was never the channel's (invited into a
// thread only) keeps its place in that thread.
import { agentsOf, askerOf, ensure } from "../projections.ts";
import type { ChatCtx, ThreadRec } from "../projections.ts";
import { referenceLine } from "./continue.ts";
import { nameOf } from "./notify.ts";
import { familyOf, grantsOf, revokeGrants, trashOwned } from "./owned.ts";

export async function agentOutOfChannel(ctx: ChatCtx, channel: { id: string; mainThread: string }, agentId: string): Promise<void> {
  ensure(ctx.db);
  // also one taken out before this rule, so that taking it out once more clears the older threads
  if (ctx.db.all(`SELECT 1 FROM chat_thread_agent WHERE "thread" = ? AND "agentId" = ?`, channel.mainThread, agentId).length === 0) return;
  await agentOutOfThreads(ctx, channel, agentId, familyOf(ctx, channel.mainThread));
}

/** The same for one that may only be in a thread under it. */
export async function agentOutOfThreads(ctx: ChatCtx, channel: { id: string; mainThread: string }, agentId: string, threads: readonly string[]): Promise<void> {
  const { id: channelId, mainThread } = channel;
  const seats = threads.flatMap((thread) => {
    const seat = agentsOf(ctx.db, thread).find((a) => a.agentId === agentId);
    return seat ? [{ thread, owned: seat.owned === true }] : [];
  });
  for (const s of seats) await revokeGrants(ctx, s.thread, agentId, grantsOf(ctx, s.thread, agentId));
  const by = askerOf(ctx);
  if (seats.some((s) => s.thread === mainThread)) ctx.emit("channel.agent_removed", channelId, { channelId, agentId });
  for (const s of seats) {
    ctx.db.run(
      "UPDATE chat_thread_agent SET deleted_at = ?, version = version + 1, updated_at = ? WHERE thread = ? AND agentId = ? AND deleted_at IS NULL",
      ctx.now(),
      ctx.now(),
      s.thread,
      agentId,
    );
    ctx.emit("agent.disengaged", s.thread, { threadId: s.thread, agentId, by });
  }
  // an agent a thread made for itself goes with its place in it, as when it is taken out of that thread
  if (seats.some((s) => s.owned)) await trashOwned(ctx, [agentId]);
}

/** Somebody named it in a thread again: the thread says who, so nobody is surprised that it is back. Called when addAgent says it was taken out of the channel. */
export async function broughtBack(ctx: ChatCtx, thread: ThreadRec, agentId: string): Promise<void> {
  const [who, agent] = await Promise.all([nameOf(ctx, askerOf(ctx)), nameOf(ctx, agentId)]);
  referenceLine(ctx, thread, `${who} brought ${agent} into this thread.`);
}
