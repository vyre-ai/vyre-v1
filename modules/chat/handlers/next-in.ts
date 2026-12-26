// Who gets a chat when somebody goes. One rule for the chat (departures.ts) and for the agents made in it (the host asks before it hands them on, host/src/seams/chat-agents.ts), so both go to the same
// person. An open chat has no such list for its agents: they are the team's.
import { channelBy, membersOf, threadBy } from "../projections.ts";
import type { ChatCtx, ThreadRec } from "../projections.ts";
import { familyOf } from "./owned.ts";
import { asPerson, canSpeak, chainOf, isPrivateRoot, seesSpace } from "./may-read.ts";

/** Only its own people read this chat: a chat or a thread narrowed to some people, a chat not opened to its project, and all that hangs in an invite-only channel. */
function closedChat(ctx: ChatCtx, chain: readonly ThreadRec[]): boolean {
  const root = chain[chain.length - 1]!;
  if (chain.some((t) => t.reach === "people")) return true;
  if (root.channelId !== undefined && channelBy(ctx.db, root.channelId)?.visibility === "invite") return true;
  return isPrivateRoot(root) && !(root.projectId !== undefined && root.reach === "project");
}

/**
 * The people who can take this chat over from `gone`, the first in line first: its starter, then in the order they came, then those of the chat it hangs under. They can read it and are active members of the
 * Space; a guest or somebody suspended never gets a chat or an agent. With no door to ask (module tests) everybody is a member.
 */
export function heirsOf(ctx: ChatCtx, t: ThreadRec, gone: string): string[] {
  const people = new Set(chainOf(ctx, t).flatMap((c) => [c.starter, ...membersOf(ctx.db, c.id)]));
  return [...people].filter((p) => {
    if (!p.startsWith("usr_") || p === gone) return false;
    const as = asPerson(ctx, p);
    return canSpeak(as, t) && (ctx.mayAll === undefined || seesSpace(as));
  });
}

/** For each chat: null when it is open to more than its own people, else who can take it over. A chat that is gone has nobody left. */
export function nextIn(ctx: ChatCtx, i: { threads: string[]; gone: string }): Record<string, string[] | null> {
  const out: Record<string, string[] | null> = {};
  for (const id of i.threads) {
    const t = threadBy(ctx.db, id);
    if (!t) out[id] = [];
    else out[id] = closedChat(ctx, chainOf(ctx, t)) ? heirsOf(ctx, t, i.gone) : null;
  }
  return out;
}

/** This chat and its threads, as far as `gone` is shut out of them now: for each, who can take over what they made there, whoever manages the chat first. */
export function shutTo(ctx: ChatCtx, i: { threadId: string; gone: string }): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const id of familyOf(ctx, i.threadId)) {
    const t = threadBy(ctx.db, id);
    if (!t || canSpeak(asPerson(ctx, i.gone), t)) continue;
    const root = chainOf(ctx, t).at(-1)!;
    const manages = (p: string): boolean => root.channelId !== undefined && ctx.mayAll?.([p], { perm: null, level: "manage" }, { type: "channel", id: root.channelId }) === true;
    const heirs = heirsOf(ctx, t, i.gone);
    out[id] = [...heirs.filter(manages), ...heirs.filter((p) => !manages(p))];
  }
  return out;
}
