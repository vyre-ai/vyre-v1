// Telling the screens that a post changed.
import type { ForumCtx, PostRow } from "../projections.ts";

/** Events carry ids only, and reach the same people the post does. */
export function announce(ctx: ForumCtx, r: PostRow, name: "forum.posted" | "forum.reacted"): void {
  const vis = r.place === "everyone" ? "space" : r.place === "project" ? "participants" : "private";
  const subject = r.place === "project" ? `project/${r.project_id}` : r.id;
  ctx.emit(name, subject, { postId: r.id, rootId: r.root_id, ...(r.project_id ? { projectId: r.project_id } : {}) }, { vis });
}
