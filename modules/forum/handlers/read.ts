// Read: the feed, one post with what is above and under it, and the post as the contract returns it.
import { given, gone, raise, reach, visible } from "../projections.ts";
import type { ForumCtx, Place, PostRow, Reach } from "../projections.ts";
import { matching } from "../match.ts";
import { NO_TOPIC, topicRow } from "../topics.ts";
import { choicesOut } from "./choices.ts";
import { jobUnder } from "./job.ts";
import { filesOf } from "./files.ts";
import { mayShow } from "./from-open.ts";
import { skillOn } from "./teach.ts";
import { mentionsOf } from "./told.ts";

const LATEST = 2;
const JOINED = 2;

/** The post as the caller gets it. The thread it was written in is only for the person it was written for. */
export function postOut(ctx: ForumCtx, r: PostRow, withText = false) {
  const me = ctx.principal.kind === "person" ? ctx.principal.id : ctx.actingFor;
  const reactions = ctx.db.all(
    "SELECT reaction, by_id FROM forum_reaction WHERE post_id = ? ORDER BY at, by_id",
    r.id,
  ) as { reaction: string; by_id: string }[];
  const names = [...new Set(reactions.map((x) => x.reaction))];
  const files = filesOf(ctx, r.id);
  const skill = skillOn(ctx, r, withText);
  const topic = r.topic_id ? topicRow(ctx, r.topic_id) : undefined;
  const mentions = mentionsOf(r);
  const choices = choicesOut(ctx, r.id);
  return {
    postId: r.id,
    rootId: r.root_id,
    ...(r.parent_id ? { parentId: r.parent_id } : {}),
    place: topic ? ("topic" as const) : r.place,
    ...(topic ? { topic: { topicId: topic.id, name: topic.name, for: topic.audience } } : {}),
    ...(r.project_id ? { projectId: r.project_id } : {}),
    by: { kind: r.author_kind, id: r.author_id },
    ...(r.author_kind === "agent" ? { forPerson: r.person } : {}),
    ...(r.model ? { model: r.model } : {}),
    ...(r.engine ? { engine: r.engine } : {}),
    ...(r.thread_id && r.person === me ? { threadId: r.thread_id } : {}),
    body: r.body,
    ...(r.more ? { more: r.more } : {}),
    ...(r.mark ? { mark: r.mark } : {}),
    ...(mentions.length ? { mentions } : {}),
    createdAt: r.created_at,
    ...(files.length ? { files } : {}),
    ...(skill ? { skill } : {}),
    ...(choices ? { choices } : {}),
    reactions: names.map((reaction) => {
      const who = reactions.filter((x) => x.reaction === reaction).map((x) => x.by_id);
      return { reaction, count: who.length, mine: who.includes(ctx.principal.id), who };
    }),
  };
}

/** How many answers are anywhere under a post, and the latest ones. */
function underRoot(ctx: ForumCtx, r: PostRow) {
  const here = "root_id = ? AND parent_id IS NOT NULL AND id NOT IN (SELECT value FROM json_each(?))";
  const out = JSON.stringify(gone(ctx));
  const n = ctx.db.all(`SELECT COUNT(*) AS n FROM forum_post WHERE ${here}`, r.id, out) as { n: number }[];
  const latest = ctx.db.all(`SELECT * FROM forum_post WHERE ${here} ORDER BY created_at DESC, id DESC LIMIT ?`, r.id, out, LATEST) as PostRow[];
  return { ...postOut(ctx, r), replies: n[0]?.n ?? 0, latest: latest.reverse().map((x) => postOut(ctx, x)) };
}

// compared here and not with LIKE, which ignores capitals only in A to Z
const fold = (s: string): string => s.normalize("NFC").toLowerCase();

/** The posts that have every word, in the post or in the answers under it. Which of them the caller may see is decided by the query that uses this. */
function rootsWith(ctx: ForumCtx, q: string): string[] {
  const all = ctx.db.all("SELECT root_id, body, more FROM forum_post WHERE id NOT IN (SELECT value FROM json_each(?))", JSON.stringify(gone(ctx))) as { root_id: string; body: string; more: string | null }[];
  const words = fold(q).split(/\s+/).filter(Boolean);
  const threads = new Map<string, string>();
  for (const p of all) threads.set(p.root_id, `${threads.get(p.root_id) ?? ""}\n${fold(p.body)}\n${fold(p.more ?? "")}`);
  return [...threads].filter(([, text]) => words.every((w) => text.includes(w))).map(([id]) => id);
}

/** The part of a query that leaves out every post the caller may not read. */
export function readable(ctx: ForumCtx, may: Reach): { where: string; args: unknown[] } {
  const used = ctx.db.all("SELECT DISTINCT project_id AS id FROM forum_post WHERE place = 'project'") as { id: string }[];
  const topics = ctx.db.all("SELECT id FROM forum_topic") as { id: string }[];
  return {
    where:
      "id NOT IN (SELECT value FROM json_each(?)) AND ((topic_id IS NULL AND ((place = 'everyone' AND ?) OR (place = 'me' AND person = ?) OR (place = 'project' AND project_id IN (SELECT value FROM json_each(?))))) OR topic_id IN (SELECT value FROM json_each(?)))",
    args: [JSON.stringify(gone(ctx)), may.everyone ? 1 : 0, may.me, JSON.stringify(used.map((p) => p.id).filter(may.project)), JSON.stringify(topics.map((t) => t.id).filter(may.topic))],
  };
}

/** Posts, the one with the newest answer first. What the caller may not see is left out in the query, so a page is always full. */
export async function feed(
  ctx: ForumCtx,
  input: { place?: Place | "topic"; topicId?: string; projectId?: string; q?: string; match?: string; except?: string[]; cursor?: string; limit?: number },
) {
  const may = await reach(ctx);
  if (input.projectId !== undefined && !may.project(input.projectId))
    raise(ctx, "validation.not_found", "There is no such project.");
  const open = readable(ctx, may);
  const where = ["parent_id IS NULL", open.where];
  const args: unknown[] = [...open.args];
  if (input.place === "topic") where.push("topic_id IS NOT NULL");
  else if (input.place !== undefined) {
    where.push("topic_id IS NULL AND place = ?");
    args.push(input.place);
  }
  if (input.topicId !== undefined) {
    if (!may.topic(input.topicId)) raise(ctx, "validation.not_found", NO_TOPIC);
    where.push("topic_id = ?");
    args.push(input.topicId);
  }
  if (input.projectId !== undefined) {
    where.push("project_id = ?");
    args.push(input.projectId);
  }
  // each word, in the post or in any answer under it (an answer is read by the same people as its post, so this shows nothing new)
  for (const word of (input.q ?? "").split(/\s+/).filter(Boolean)) {
    where.push("id IN (SELECT value FROM json_each(?))");
    args.push(JSON.stringify(rootsWith(ctx, word)));
  }
  if (input.match !== undefined) {
    // each comes alone: no post above it and no answers under it, so nothing else is read with it
    const found = matching(ctx, { where: where.join(" AND "), args }, input.match, input.except ?? []);
    given(ctx, found);
    return {
      posts: found.map((r) => {
        const { parentId: _above, ...one } = postOut(ctx, r);
        return { ...one, rootId: r.id, replies: 0, latest: [] };
      }),
    };
  }
  const after = /^(\d+):(.+)$/.exec(input.cursor ?? "");
  if (after) {
    where.push("(active_at, id) < (?, ?)");
    args.push(Number(after[1]), after[2]);
  }
  const limit = input.limit ?? 30;
  const rows = ctx.db.all(
    `SELECT * FROM forum_post WHERE ${where.join(" AND ")} ORDER BY active_at DESC, id DESC LIMIT ?`,
    ...args,
    limit + 1,
  ) as PostRow[];
  const page = rows.slice(0, limit);
  given(ctx, page);
  const last = page.at(-1);
  const asked = new Map<string, Promise<boolean>>();
  const posts = [];
  for (const r of page) {
    const post = underRoot(ctx, r);
    posts.push({ ...post, ...(await mayShow(ctx, r, post.replies, asked)) });
  }
  return {
    posts,
    ...(rows.length > limit && last ? { next: `${last.active_at}:${last.id}` } : {}),
  };
}

/** One post on its own page: what it answers, up to the first post, and its direct answers, oldest first, each with the start of what was answered to it. */
export async function get(ctx: ForumCtx, input: { postId: string }) {
  const r = await visible(ctx, input.postId);
  const out = new Set(gone(ctx));
  const thread = (ctx.db.all("SELECT * FROM forum_post WHERE root_id = ? ORDER BY created_at, id", r.root_id) as PostRow[]).filter((x) => !out.has(x.id));
  const byId = new Map(thread.map((x) => [x.id, x]));
  const above: PostRow[] = [];
  for (let at = r.parent_id; at; at = byId.get(at)?.parent_id ?? null) {
    const up = byId.get(at);
    if (!up) break;
    above.unshift(up);
  }
  const kids = new Map<string, PostRow[]>();
  for (const x of thread) if (x.parent_id) kids.set(x.parent_id, [...(kids.get(x.parent_id) ?? []), x]);
  const below = (x: PostRow): number => (kids.get(x.id) ?? []).reduce((n, y) => n + 1 + below(y), 0);
  // the first answer, and the first answer to that: shown joined to the reply
  const chain = (x: PostRow): PostRow[] => {
    const out: PostRow[] = [];
    for (let at = kids.get(x.id)?.[0]; at && out.length < JOINED; at = kids.get(at.id)?.[0]) out.push(at);
    return out;
  };
  given(ctx, [r]); // what is above and under a post is read by the same people
  const job = await jobUnder(ctx, (r as PostRow & { job_task_id?: string | null }).job_task_id ?? null);
  return {
    ...(job ? { job } : {}),
    post: { ...postOut(ctx, r, true), ...(await mayShow(ctx, r, below(r))) },
    above: above.map((x) => postOut(ctx, x)),
    replies: (kids.get(r.id) ?? []).map((x) => ({ ...postOut(ctx, x), replies: below(x), then: chain(x).map((y) => postOut(ctx, y)) })),
  };
}
