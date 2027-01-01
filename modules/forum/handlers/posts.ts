// Write: a post, a reply, a reaction. Everything about who wrote it comes from the call itself, never from the input.
import { mintId } from "../../../lib/ids.ts";
import { redact } from "../../../lib/secret-scrub.ts";
import { agentBound } from "../../../lib/redact.ts";
import { mayWriteTo, personOf, raise, reach, seesProject, visible } from "../projections.ts";
import { choose as chooseTopic } from "../topics.ts";
import type { Chosen, Named } from "../topics.ts";
import type { ForumCtx, PostRow, Where } from "../projections.ts";
import { postOut } from "./read.ts";
import { checkFiles, storeFiles } from "./files.ts";
import type { FileIn } from "./files.ts";
import { announce } from "./announce.ts";
import { fromOpen } from "./from-open.ts";
import { cleanChoices, keepChoices } from "./choices.ts";
import { checkedJobs, hasSkill, keep, ownSkill, writtenBy } from "./teach.ts";
import type { Job, Teaching } from "./teach.ts";
import { atOf, whoIsTold } from "./told.ts";
import type { At, Mention } from "./told.ts";

export interface Words {
  body: string;
  more?: string;
  mark?: "idea" | "fun" | "work" | "incident";
  files?: FileIn[];
  mentions?: Mention[];
  choices?: string[];
}

/** Keys and passwords are removed here, before the text reaches the database. */
export function words(ctx: ForumCtx, input: Words): { body: string; more: string | null } {
  const body = redact(input.body.trim()).text;
  if (body === "" && !input.files?.length) raise(ctx, "validation.bad_input", "Write something first.");
  const more = input.more?.trim() ? redact(input.more.trim()).text : null;
  return { body, more };
}

async function save(ctx: ForumCtx, to: At & { topicId?: string | null }, under: PostRow | null, input: Words, teaching: Teaching, made?: () => string) {
  const person = personOf(ctx);
  await mayWriteTo(ctx, to);
  const text = words(ctx, input);
  const files = checkFiles(ctx, input.files);
  const choices = cleanChoices(ctx, input.choices);
  const by = await writtenBy(ctx);
  const open = to.place === "me" ? await fromOpen(ctx) : null;
  const { told, notTold } = await whoIsTold(ctx, to, person, under, input.mentions ?? []);
  const fileRows = await storeFiles(ctx, files);
  const at = ctx.now();
  const id = mintId("pst", at).replaceAll("-", "");
  const r: PostRow = {
    id,
    root_id: under?.root_id ?? id,
    parent_id: under?.id ?? null,
    place: to.place,
    project_id: to.projectId,
    topic_id: to.topicId ?? null,
    person,
    author_kind: ctx.principal.kind === "agent" ? "agent" : "person",
    author_id: ctx.principal.id,
    ...by,
    mark: input.mark ?? null,
    // a post an agent asked for and a person said yes to is that person's: it does not point others at their chat
    thread_id: ctx.principal.kind === "agent" ? (ctx.thread ?? null) : null,
    ...text,
    told: told.length ? JSON.stringify(told) : null,
    created_at: at,
    active_at: at,
    from_open: open,
  };
  // in one go: a post that is saved is also told of, when the server is killed right here too (host/src/daemon/owed-events.ts)
  const write = (): void => {
    if (made) r.topic_id = made();
    ctx.db.run(
      "INSERT INTO forum_post (id, root_id, parent_id, place, project_id, person, author_kind, author_id, model, engine, thread_id, body, more, created_at, active_at, mark, topic_id, from_open, told) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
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
      r.topic_id,
      r.from_open,
      r.told,
    );
    fileRows(r.id);
    keepChoices(ctx, r.id, choices);
    keep(ctx, r.root_id, at, by.model, teaching);
    if (under) ctx.db.run("UPDATE forum_post SET active_at = ? WHERE id = ?", at, r.root_id);
    announce(ctx, r, "forum.posted");
  };
  if (ctx.db.batch) ctx.db.batch(write);
  else write();
  return { post: postOut(ctx, r), ...(notTold.length ? { notTold } : {}) };
}

export type Aimed = Named & { place: Where["place"] | "topic"; projectId?: string };

/** The place of a post, read from what it names. An agent that names nobody writes for its person alone; a person says who reads it. */
export function placed(ctx: ForumCtx, input: Partial<Aimed>): Aimed["place"] {
  if (input.place !== undefined) return input.place;
  if (input.topicId !== undefined || input.topic !== undefined) return "topic";
  if (input.projectId !== undefined) return "project";
  return agentBound(ctx) ? "me" : raise(ctx, "validation.bad_input", "Say who the post is for.");
}

/** Where a new post goes, refused when the caller may not name that place. Nothing is saved: `make` creates a topic of a new name. */
export async function aim(ctx: ForumCtx, input: Aimed): Promise<At & { topicId: string | null; make?: () => string }> {
  const named = input.topicId !== undefined || input.topic !== undefined;
  if ((input.place === "topic") !== named || (input.topicId !== undefined && input.topic !== undefined))
    raise(ctx, "validation.bad_input", "A topic post names its topic, and only a topic post does.");
  if ((input.place === "project") !== (input.projectId !== undefined))
    raise(ctx, "validation.bad_input", "A project post names its project, and only a project post does.");
  if (input.projectId !== undefined && !seesProject(ctx, input.projectId))
    raise(ctx, "validation.not_found", "There is no such project.");
  if (input.place !== "topic") return { place: input.place, projectId: input.projectId ?? null, topicId: null };
  const { topic, people, make }: Chosen = chooseTopic(ctx, await reach(ctx), input);
  return { place: topic.audience === "everyone" ? "everyone" : "me", projectId: null, topicId: topic.id, topic, people, ...(make ? { make } : {}) };
}

export async function post(ctx: ForumCtx, input: Words & Partial<Aimed> & { skill?: string; jobs?: Job[] }) {
  const { make, ...to } = await aim(ctx, { ...input, place: placed(ctx, input) });
  if ((input.skill === undefined) !== !input.jobs?.length)
    raise(ctx, "validation.bad_input", "A skill comes with its results on past jobs, and only a skill does.");
  const teaching: Teaching =
    input.skill === undefined ? { jobs: [] } : { jobs: await checkedJobs(ctx, input.jobs!, ctx.principal.id), skill: await ownSkill(ctx, input.skill) };
  return save(ctx, to, null, input, teaching, make);
}

export async function reply(ctx: ForumCtx, input: Words & { postId: string; jobs?: Job[] }) {
  const under = await visible(ctx, input.postId);
  if (input.jobs?.length && !hasSkill(ctx, under.root_id)) raise(ctx, "validation.bad_input", "There is no skill on that post to give results for.");
  const jobs = input.jobs?.length ? await checkedJobs(ctx, input.jobs, (await visible(ctx, under.root_id)).author_id) : [];
  return save(ctx, { ...atOf(ctx, under), topicId: under.topic_id }, under, input, { jobs });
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
