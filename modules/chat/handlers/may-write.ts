// Whether an alarm may still answer in the chat it was set in: the rules a new message meets (handlers/post.ts), asked before the agent is woken.
import { ARCHIVED_REASON } from "../../../lib/archived-line.ts";
import { channelBy, threadBy } from "../projections.ts";
import type { ChatCtx } from "../projections.ts";
import { isMainChat } from "./agent-main.ts";
import { canSpeak, mayAskInChat } from "./may-read.ts";

export type MayWrite = { ok: true; threadId: string } | { ok: false; why: "gone" | "you" | "agent" | "archived" | "archived_project" | "closed" };

type Authorize = (action: { perm: string | null; level: string; cap: string }, resource: { type: string; id: string }) => { effect?: string; reason?: string };

export function mayWrite(ctx: ChatCtx, i: { threadId: string; agentId: string }): MayWrite {
  let t = threadBy(ctx.db, i.threadId);
  while (t?.kind === "helper" && t.parentThreadId !== undefined) t = threadBy(ctx.db, t.parentThreadId);
  if (t === null) return { ok: false, why: "gone" };
  const authorize = (ctx as ChatCtx & { authorize?: Authorize }).authorize;
  // asked as the message it would be: the door then says so when the project is archived
  const door = authorize?.({ perm: null, level: "use", cap: "chat.post" }, { type: "thread", id: t.id });
  if (door?.reason === ARCHIVED_REASON) return { ok: false, why: "archived_project" };
  if (!canSpeak(ctx, t) || door?.effect === "deny") return { ok: false, why: "you" };
  let at: typeof t | null = t;
  while (at?.kind === "thread" && at.parentThreadId !== undefined && at.channelId === undefined) at = threadBy(ctx.db, at.parentThreadId);
  if (at?.channelId !== undefined && channelBy(ctx.db, at.channelId)?.archived) return { ok: false, why: "archived" };
  if (t.closedAt !== undefined && t.projectId === undefined && !isMainChat(ctx.db, t)) return { ok: false, why: "closed" };
  return mayAskInChat(ctx, i.agentId, t.id) ? { ok: true, threadId: t.id } : { ok: false, why: "agent" };
}
