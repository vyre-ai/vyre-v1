// The topics a caller may see, with when each last moved, and follow or mute on one. Only topics with a post the caller may read are listed, by the same rule as the feed: no name and no count of the rest.
import { agentBound } from "../../../lib/redact.ts";
import { given, raise, reach } from "../projections.ts";
import type { ForumCtx, PostRow } from "../projections.ts";
import { NO_TOPIC, peopleIn, topicRow } from "../topics.ts";
import { readable } from "./read.ts";

export async function topics(ctx: ForumCtx) {
  const open = readable(ctx, await reach(ctx));
  const rows = ctx.db.all(
    `SELECT *, MAX(active_at) AS last FROM forum_post WHERE parent_id IS NULL AND (topic_id IS NOT NULL OR place = 'project') AND ${open.where}
     GROUP BY topic_id, project_id ORDER BY last DESC, id DESC`,
    ...open.args,
  ) as (PostRow & { last: number })[];
  given(ctx, rows);
  const me = ctx.principal.kind === "person" ? ctx.principal.id : null;
  const yours = new Map(
    (ctx.db.all("SELECT ref, state FROM forum_follow WHERE person = ?", me) as { ref: string; state: "follow" | "mute" }[]).map((f) => [f.ref, f.state]),
  );
  return {
    topics: rows.map((r) => {
      const t = r.topic_id ? topicRow(ctx, r.topic_id) : undefined;
      const state = yours.get(r.topic_id ?? r.project_id ?? "");
      return {
        ...(t ? { topicId: t.id, name: t.name, for: t.audience } : { projectId: r.project_id! }),
        ...(t?.audience === "people" ? { people: peopleIn(ctx, t.id) } : {}),
        lastAt: r.last,
        ...(state ? { yours: state } : {}),
      };
    }),
  };
}

export async function follow(ctx: ForumCtx, input: { topicId?: string; projectId?: string; state: "follow" | "mute" | "none" }) {
  if (ctx.principal.kind !== "person" || agentBound(ctx)) raise(ctx, "permission.no_grant", "Following is for a person to choose.");
  if ((input.topicId === undefined) === (input.projectId === undefined)) raise(ctx, "validation.bad_input", "Name one topic or one project.");
  const may = await reach(ctx);
  if (input.topicId !== undefined && !may.topic(input.topicId)) raise(ctx, "validation.not_found", NO_TOPIC);
  if (input.projectId !== undefined && !may.project(input.projectId)) raise(ctx, "validation.not_found", "There is no such project.");
  const ref = input.topicId ?? input.projectId!;
  ctx.db.run("DELETE FROM forum_follow WHERE person = ? AND ref = ?", ctx.principal.id, ref);
  if (input.state !== "none") ctx.db.run("INSERT INTO forum_follow (person, ref, state) VALUES (?, ?, ?)", ctx.principal.id, ref, input.state);
  return { state: input.state };
}
