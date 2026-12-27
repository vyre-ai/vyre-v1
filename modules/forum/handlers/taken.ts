// Take back: a person removes what their agent posted to others, and can put it back. Nothing is erased. Never an agent or a program for them.
import { agentBound } from "../../../lib/redact.ts";
import { maySee, personOf, raise, reach } from "../projections.ts";
import type { ForumCtx, PostRow } from "../projections.ts";
import { topicRow } from "../topics.ts";
import { announce } from "./announce.ts";

const themselves = (ctx: ForumCtx): string => {
  if (agentBound(ctx)) raise(ctx, "permission.no_grant", "Only the person an agent posted for can do this.");
  return personOf(ctx);
};

export async function takeBack(ctx: ForumCtx, input: { postId: string; on?: boolean }) {
  const person = themselves(ctx);
  // read by its id, since a post already taken back is not found the usual way
  const r = ctx.db.all("SELECT * FROM forum_post WHERE id = ? AND author_kind = \u0027agent\u0027 AND person = ?", input.postId, person)[0] as PostRow | undefined;
  if (!r) raise(ctx, "validation.not_found", "There is no such post.");
  const on = input.on !== false;
  // putting it back shows it to those readers again, so it takes what writing there takes now
  if (!on && !maySee(r, await reach(ctx))) raise(ctx, "permission.no_grant", "You can no longer open the place this was posted in, so it stays taken back.");
  ctx.db.run(`UPDATE forum_post SET taken_at = ${on ? "COALESCE(taken_at, ?)" : "NULL"} WHERE id = ?`, ...(on ? [ctx.now()] : []), r.id);
  announce(ctx, r, "forum.reacted");
  return { takenBack: on };
}

/** What the agents of this chat posted that others can read, oldest first, for the lines in the chat. */
export async function fromChat(ctx: ForumCtx, input: { threadId: string }) {
  const person = themselves(ctx);
  const rows = ctx.db.all(
    "SELECT * FROM forum_post WHERE thread_id = ? AND author_kind = \u0027agent\u0027 AND person = ? AND (place <> \u0027me\u0027 OR topic_id IS NOT NULL) ORDER BY created_at, id",
    input.threadId,
    person,
  ) as (PostRow & { taken_at: number | null })[];
  return {
    posts: rows.flatMap((r) => {
      const topic = r.topic_id ? topicRow(ctx, r.topic_id) : undefined;
      if (topic?.audience === "me") return [];
      return [{
        postId: r.id,
        agentId: r.author_id,
        place: topic ? ("topic" as const) : r.place,
        ...(topic ? { topic: topic.name } : {}),
        ...(r.project_id ? { projectId: r.project_id } : {}),
        reply: r.parent_id !== null,
        createdAt: r.created_at,
        takenBack: r.taken_at !== null,
      }];
    }),
  };
}
