// May everyone in the company open what an agent had when it wrote this post? Asked while it is written, of the same memory of reads the door asks (host/src/seams/answer-reads.ts), and again when its
// person shows it to everyone: a file or a folder may have been closed to somebody since.
import { readPlace, restsOn } from "../../../host/src/seams/answer-reads.ts";
import type { HeldRead } from "../../../host/src/seams/answer-reads.ts";
import { anyClosed, membersIn } from "../../../lib/closed-words.ts";
import type { ForumCtx, PostRow } from "../projections.ts";
import { hasSkill } from "./teach.ts";

const openNow = async (ctx: ForumCtx, reads: readonly HeldRead[], person: string): Promise<boolean> =>
  !(await anyClosed(ctx, reads, membersIn(ctx), person));

/** What it was written from, when every member may open all of it; null when something is closed or it is not known. */
export async function fromOpen(ctx: ForumCtx): Promise<string | null> {
  const place = readPlace(ctx);
  if (ctx.principal.kind !== "agent" || ctx.actingFor === undefined || place === undefined) return null;
  const reads = restsOn(place, ctx.principal.id, ctx.actingFor);
  return (await openNow(ctx, reads, ctx.actingFor)) ? JSON.stringify(reads) : null;
}

/** An Only-you post an agent wrote from open things: its person may show it to everyone. */
export const showable = (r: PostRow): r is PostRow & { from_open: string } =>
  r.place === "me" && r.parent_id === null && r.topic_id === null && r.author_kind === "agent" && typeof r.from_open === "string";

/** Is all it was written from open to every member now? */
export const stillOpen = (ctx: ForumCtx, r: { from_open: string }, person: string): Promise<boolean> =>
  openNow(ctx, JSON.parse(r.from_open) as HeldRead[], person);

/** Would the press go through now? Asked while a page is read, so nobody gets a button that only says no. forum.show asks all of it again. */
export async function mayShow(ctx: ForumCtx, r: PostRow, replies: number, asked = new Map<string, Promise<boolean>>()): Promise<{ mayShow?: true }> {
  if (ctx.principal.kind !== "person" || r.person !== ctx.principal.id || replies > 0 || !showable(r) || hasSkill(ctx, r.id)) return {};
  // posts of one chat rest on the same reads: asked once for a page
  const open = asked.get(r.from_open) ?? stillOpen(ctx, r, r.person);
  asked.set(r.from_open, open);
  return (await open) ? { mayShow: true } : {};
}
