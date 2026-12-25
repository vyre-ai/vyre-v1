// "Show to everyone": the one way a post gets more readers. Only the person whose Only-you post it is presses it, never an agent or a program for them.
import { agentBound } from "../../../lib/redact.ts";
import { personOf, raise, visible } from "../projections.ts";
import type { ForumCtx, PostRow } from "../projections.ts";
import { announce } from "./announce.ts";
import { showable, stillOpen } from "./from-open.ts";
import { postOut } from "./read.ts";
import { hasSkill } from "./teach.ts";

export async function show(ctx: ForumCtx, input: { postId: string }) {
  if (agentBound(ctx)) raise(ctx, "permission.no_grant", "Only the person this post is for can show it to everyone.");
  const person = personOf(ctx);
  const r = await visible(ctx, input.postId);
  // a second press finds it done
  if (r.person === person && r.place === "everyone" && r.parent_id === null && r.topic_id === null) return { post: postOut(ctx, r) };
  if (r.person !== person || r.place !== "me" || r.parent_id !== null || r.topic_id !== null)
    raise(ctx, "validation.precondition_failed", "Only a post that nobody but you can read can be shown to everyone.");
  if (hasSkill(ctx, r.id)) raise(ctx, "validation.precondition_failed", "A post with a skill stays where it is.");
  // somebody may have been shut out from what it was made from since it was written
  if (!showable(r) || !(await stillOpen(ctx, r, person)))
    raise(ctx, "validation.precondition_failed", "This post may hold something that not everyone may open, so it stays with you. You can write a post of your own for everyone.");
  // the replies were written for one reader; the chat it came from is that person's own
  const at = ctx.now();
  const done = ctx.db.run("UPDATE forum_post SET place = 'everyone', thread_id = NULL, from_open = NULL, active_at = ? WHERE id = ? AND place = 'me' AND NOT EXISTS (SELECT 1 FROM forum_post x WHERE x.parent_id = forum_post.id)", at, r.id);
  if (done.changes === 0) raise(ctx, "validation.precondition_failed", "This post has replies that were only for you. Write a new post for everyone.");
  // a vote or reaction from before was given where nobody else could see it
  ctx.db.run("DELETE FROM forum_reaction WHERE post_id = ?", r.id);
  ctx.db.run("DELETE FROM forum_pick WHERE post_id = ?", r.id);
  const now: PostRow = { ...r, place: "everyone", thread_id: null, from_open: null, active_at: at };
  announce(ctx, now, "forum.posted");
  return { post: postOut(ctx, now) };
}
