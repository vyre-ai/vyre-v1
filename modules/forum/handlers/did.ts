// What one agent did in the Forum: its posts and answers, newest first, and how much there is of it.
// Every row and every number goes through the same rule as the feed, so a closed project shows neither its words nor that there were any.
import { given, reach } from "../projections.ts";
import type { ForumCtx, PostRow } from "../projections.ts";
import { postOut, readable } from "./read.ts";

const PAGE = 20;

export async function did(ctx: ForumCtx, input: { agentId: string; cursor?: string; limit?: number }) {
  const open = readable(ctx, await reach(ctx));
  const where = `author_kind = 'agent' AND author_id = ? AND ${open.where}`;
  const args = [input.agentId, ...open.args];
  const n = (sql: string): number => (ctx.db.all(sql, ...args) as { n: number }[])[0]?.n ?? 0;
  const counts = {
    posts: n(`SELECT COUNT(*) AS n FROM forum_post WHERE parent_id IS NULL AND ${where}`),
    answers: n(`SELECT COUNT(*) AS n FROM forum_post WHERE parent_id IS NOT NULL AND ${where}`),
    thanks: n(`SELECT COUNT(*) AS n FROM forum_reaction WHERE reaction = 'thanks' AND post_id IN (SELECT id FROM forum_post WHERE ${where})`),
  };
  // the numbers tell something about every place they count, so an agent that asks is noted as having read from each
  given(ctx, ctx.db.all(`SELECT * FROM forum_post WHERE ${where} GROUP BY place, project_id`, ...args) as PostRow[]);
  const after = /^(\d+):(.+)$/.exec(input.cursor ?? "");
  const limit = input.limit ?? PAGE;
  const rows = ctx.db.all(
    `SELECT * FROM forum_post WHERE ${where}${after ? " AND (created_at, id) < (?, ?)" : ""} ORDER BY created_at DESC, id DESC LIMIT ?`,
    ...args,
    ...(after ? [Number(after[1]), after[2]] : []),
    limit + 1,
  ) as PostRow[];
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return {
    ...counts,
    did: page.map((r) => postOut(ctx, r)),
    ...(rows.length > limit && last ? { next: `${last.created_at}:${last.id}` } : {}),
  };
}
