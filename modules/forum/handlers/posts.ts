// Write: a post, a reply, a reaction. Everything about who wrote it comes from the call itself, never from the input.
import { mintId } from "../../../lib/ids.ts";
import { redact } from "../../../lib/secret-scrub.ts";
import { agentBound } from "../../../lib/redact.ts";
import { mayWriteTo, personOf, raise, seesProject, visible } from "../projections.ts";
import type { ForumCtx, PostRow, Where } from "../projections.ts";
import { postOut } from "./read.ts";
import { checkFiles, keepFiles } from "./files.ts";
import type { FileIn } from "./files.ts";
import { checkedJobs, hasSkill, keep, ownSkill, writtenBy } from "./teach.ts";
import type { Job, Teaching } from "./teach.ts";

interface Words {
  body: string;
  more?: string;
  mark?: "idea" | "fun";
  files?: FileIn[];
}

/** Keys and passwords are removed here, before the text reaches the database. */
function words(ctx: ForumCtx, input: Words): { body: string; more: string | null } {
  const body = redact(input.body.trim()).text;
  if (body === "" && !input.files?.length) raise(ctx, "validation.bad_input", "Write something first.");
  const more = input.more?.trim() ? redact(input.more.trim()).text : null;
  return { body, more };
}

/** Events carry ids only, and reach the same people the post does. */
function announce(ctx: ForumCtx, r: PostRow, name: "forum.posted" | "forum.reacted"): void {
  const vis = r.place === "everyone" ? "space" : r.place === "project" ? "participants" : "private";
  const subject = r.place === "project" ? `project/${r.project_id}` : r.id;
  ctx.emit(name, subject, { postId: r.id, rootId: r.root_id, ...(r.project_id ? { projectId: r.project_id } : {}) }, { vis });
}

async function save(ctx: ForumCtx, to: Where, under: PostRow | null, input: Words, teaching: Teaching) {
  const person = personOf(ctx);
  await mayWriteTo(ctx, to);
  const text = words(ctx, input);
  const files = checkFiles(ctx, input.files);
  const by = await writtenBy(ctx);
  const at = ctx.now();
  const id = mintId("pst", at).replaceAll("-", "");
  const r: PostRow = {
    id,
    root_id: under?.root_id ?? id,
    parent_id: under?.id ?? null,
    place: to.place,
    project_id: to.projectId,
    person,
    author_kind: ctx.principal.kind === "agent" ? "agent" : "person",
    author_id: ctx.principal.id,
    ...by,
    mark: input.mark ?? null,
    thread_id: ctx.thread ?? null,
    ...text,
    created_at: at,
    active_at: at,
  };
  ctx.db.run(
    "INSERT INTO forum_post (id, root_id, parent_id, place, project_id, person, author_kind, author_id, model, engine, thread_id, body, more, created_at, active_at, mark) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    r.id,
    r.root_id,
    r.parent_id,
    r.place,
    r.project_id,
    r.person,
    r.author_kind,
    r.author_id,
    r.model,
    r.engine,
    r.thread_id,
    r.body,
    r.more,
    r.created_at,
    r.active_at,
    r.mark,
  );
  await keepFiles(ctx, r.id, files);
  keep(ctx, r.root_id, at, by.model, teaching);
  if (under) ctx.db.run("UPDATE forum_post SET active_at = ? WHERE id = ?", at, r.root_id);
  announce(ctx, r, "forum.posted");
  return { post: postOut(ctx, r) };
}

export async function post(ctx: ForumCtx, input: Words & { place: Where["place"]; projectId?: string; skill?: string; jobs?: Job[] }) {
  if ((input.place === "project") !== (input.projectId !== undefined))
    raise(ctx, "validation.bad_input", "A project post names its project, and only a project post does.");
  if (input.projectId !== undefined && !seesProject(ctx, input.projectId))
    raise(ctx, "validation.not_found", "There is no such project.");
  if ((input.skill === undefined) !== !input.jobs?.length)
    raise(ctx, "validation.bad_input", "A skill comes with its results on past jobs, and only a skill does.");
  const teaching: Teaching =
    input.skill === undefined ? { jobs: [] } : { jobs: await checkedJobs(ctx, input.jobs!, ctx.principal.id), skill: await ownSkill(ctx, input.skill) };
  return save(ctx, { place: input.place, projectId: input.projectId ?? null }, null, input, teaching);
}

export async function reply(ctx: ForumCtx, input: Words & { postId: string; jobs?: Job[] }) {
  const under = await visible(ctx, input.postId);
  if (input.jobs?.length && !hasSkill(ctx, under.root_id)) raise(ctx, "validation.bad_input", "There is no skill on that post to give results for.");
  const jobs = input.jobs?.length ? await checkedJobs(ctx, input.jobs, (await visible(ctx, under.root_id)).author_id) : [];
  return save(ctx, { place: under.place, projectId: under.project_id }, under, input, { jobs });
}

export async function react(ctx: ForumCtx, input: { postId: string; reaction: string; on?: boolean }) {
  const r = await visible(ctx, input.postId);
  if (input.on === false)
    ctx.db.run("DELETE FROM forum_reaction WHERE post_id = ? AND by_id = ? AND reaction = ?", r.id, ctx.principal.id, input.reaction);
  else
    ctx.db.run(
      "INSERT OR IGNORE INTO forum_reaction (post_id, person, by_id, reaction, at) VALUES (?, ?, ?, ?, ?)",
      r.id,
      personOf(ctx),
      ctx.principal.id,
      input.reaction,
      ctx.now(),
    );
  announce(ctx, r, "forum.reacted");
  // the answer carries the post only to someone who may read the Forum
  return agentBound(ctx) ? {} : { post: postOut(ctx, r) };
}
