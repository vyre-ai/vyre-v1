// An agent working in its project's chat saves into that project without a question (lead, 24 Dec): the chat's own words are what the files, records and pages there are made of.
import { everyoneIn, membersIn } from "./closed-words.ts";
import type { ClosedCtx, WordsLand } from "./closed-words.ts";

interface Chat { reach?: string; projectId?: string; recordId?: string; folderId?: string; channelId?: string }

/**
 * What is left to judge of `reads`: without the project chat's own things, when everything lands in that project and no guest reads there who is not in the chat.
 * Anything not known leaves all of them.
 */
export async function pastOwnProject<R extends { type: string; id: string | null }>(ctx: ClosedCtx, i: { home?: string | undefined; under?: Record<string, readonly string[]> | undefined; land?: WordsLand | null | undefined; asker?: string | undefined }, reads: readonly R[]): Promise<readonly R[]> {
  const { home, land, asker, under } = i;
  if (home === undefined || !land || land.partial || land.places.length === 0 || land.people.some((p) => p !== asker) || !ctx.call || !ctx.mayAll) return reads;
  const [all, members] = [everyoneIn(ctx), membersIn(ctx)];
  if (all === null || members === null) return reads;
  try {
    const { thread } = (await ctx.call("threads.get", { threadId: home })) as { thread?: Chat };
    if (thread?.reach !== "project" || thread.projectId === undefined) return reads;
    const own = new Set([`thread:${home}`, `channel:${thread.channelId}`, `project:${thread.projectId}`, `record:${thread.recordId}`, `folder:${thread.folderId}`]);
    // a file or folder somewhere inside the project's folder is the project's too
    const within = (p: { type: string; id: string | null }): boolean => (p.type === "file" || p.type === "folder") && thread.folderId !== undefined && p.id !== null && under?.[p.id]?.includes(thread.folderId) === true;
    if (!land.places.every((p) => (own.has(`${p.type}:${p.id}`) && p.type !== "thread" && p.type !== "channel") || within(p))) return reads;
    const outside = all.filter((p) => !members.includes(p) && ctx.readsChat?.([p], { type: "thread", id: home }) !== true);
    if (outside.some((g) => land.places.some((place) => ctx.mayAll!([g], { perm: null, level: "view" }, place)))) return reads;
    return reads.filter((r) => !own.has(`${r.type}:${r.id}`) && !within(r));
  } catch {
    return reads; // the chat could not be read
  }
}

/**
 * What is left to judge of `reads` without the chat a member has alone with agents: what stands there is what they typed and what the agent wrote for them.
 * A guest where the words land, another person in the chat now or ever, or anything not known leaves it in.
 */
export function pastOwnChat<R extends { type: string; id: string | null }>(ctx: ClosedCtx, i: { home?: string | undefined; asker?: string | undefined }, readers: readonly string[] | null, reads: readonly R[]): readonly R[] {
  const { home, asker } = i;
  if (home === undefined || asker === undefined || readers === null || !ctx.readsChat) return reads;
  const [all, members] = [everyoneIn(ctx), membersIn(ctx)];
  if (all === null || members === null || readers.some((p) => !members.includes(p))) return reads;
  // the chat itself, and one it was copied from or carried on from: its words stand here too. Any other chat stays in
  const own = (id: string): boolean => ctx.aloneIn?.(asker, home, id) === true && all.every((p) => (ctx.readsChat!([p], { type: "thread", id }) === true) === (p === asker));
  if (!own(home)) return reads;
  return reads.filter((r) => !(r.type === "thread" && r.id !== null && own(r.id)));
}
