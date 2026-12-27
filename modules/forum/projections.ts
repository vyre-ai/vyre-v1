// The Forum: the row, the ctx the handlers use, and the one rule for who reads and who writes. A post is for everyone in the Space, for one project's people, for one person, or in a topic (topics.ts).
// A person reads it by that place, asked at the moment they read. An agent reads in a chat, and only what everyone who reads that chat may read too: what it reads it can repeat there.
// So it gets Everyone posts and its chat's project, never a post that is only for one person. An app from outside that is in no chat yet answers only the person who connected it, so it reads what they may, still without those. It writes only where that chat already reads: that project, or the person it works for.
// What came from outside is labelled and marked by the pipeline when the answer holds the post's id (kernel law 6), so a post is always returned with its own id.
import { fail } from "../../host/src/routes/errors.ts";
import { chatAudience } from "../../lib/audience.ts";
import { notePlaces, noteRead } from "../../host/src/seams/answer-reads.ts";
import { projectOfRecord } from "../../lib/record-project.ts";
import type { Blobs } from "../../packages/contracts/src/ctx.ts";
import { agentBound } from "../../lib/redact.ts";
import type { ClosedCtx } from "../../lib/closed-words.ts";
import { mayOpen, peopleIn, topicRow } from "./topics.ts";

export interface Db {
  all(sql: string, ...args: unknown[]): unknown[];
  run(sql: string, ...args: unknown[]): { changes: number };
  /** All of it or nothing (host/src/ctx/db.ts). */
  batch?<T>(fn: () => T): T;
}

/** The part of the host Ctx the handlers use. */
export interface ForumCtx {
  space: string;
  principal: { kind: string; id: string };
  /** The person an agent acts for. */
  actingFor?: string;
  /** The thread an agent works in. */
  thread?: string;
  /** where what an agent from outside has read is kept (seams/answer-reads.ts readPlace) */
  readIn?: string;
  origin?: string;
  forAgent?: string;
  trace: { traceId: string };
  now(): number;
  db: Db;
  /** The bytes of files on posts; only this module opens them. */
  blobs: Blobs;
  authorize?(action: { perm: string | null; level: "view" }, resource: { type: string; id: string | null }): { effect: string };
  /** The door has checked this post or reply: more people may read it than saw where it was written. */
  postsWide?: boolean;
  /** Each person on their own grants, whoever is acting for them. */
  mayAll?(people: string[], action: { perm: string | null; level: "view" }, resource: { type: string; id: string | null }): boolean;
  /** This agent working for this person, each on their own grants. */
  agentMay?(agentId: string, person: string, action: { perm: string | null; level: "view" }, resource: { type: string; id: string | null }): boolean;
  emit(name: string, subject: string, payload: unknown, opts?: { vis?: string }): unknown;
  call(cap: string, input: unknown): Promise<unknown>;
  readsChat?: ClosedCtx["readsChat"];
  nothingMissing?: ClosedCtx["nothingMissing"];
  everyone?(): readonly string[];
  members?(): readonly string[];
  log?: { warn(msg: string, attrs?: Record<string, unknown>): void };
}

export type Place = "everyone" | "project" | "me";
export interface Where {
  place: Place;
  projectId: string | null;
}
export interface PostRow {
  id: string;
  root_id: string;
  parent_id: string | null;
  place: Place;
  project_id: string | null;
  topic_id: string | null;
  /** The person who wrote it, or whom the agent wrote it for. */
  person: string;
  author_kind: "person" | "agent";
  author_id: string;
  model: string | null;
  engine: string | null;
  thread_id: string | null;
  body: string;
  more: string | null;
  mark: string | null;
  /** who it tells, as JSON (handlers/told.ts) */
  told: string | null;
  created_at: number;
  active_at: number;
  /** What an agent wrote it from (JSON), when nothing of that was closed. Empty: something was closed, or it is not known. */
  from_open?: string | null;
}

type Code = Parameters<typeof fail>[0];
export function raise(ctx: ForumCtx, code: Code, message: string): never {
  throw fail(code, ctx.trace.traceId, { message });
}
const NO_POST = "There is no such post.";

/** The person a call is for: a person, or the person an agent acts for. Nobody else writes or reads. */
export function personOf(ctx: ForumCtx): string {
  const person = ctx.principal.kind === "person" ? ctx.principal.id : ctx.actingFor;
  if (!person?.startsWith("usr_")) return raise(ctx, "permission.no_grant", "Only a person, or an agent working for one, can use the Forum.");
  // a guest has no View on the Space: the Forum is for the people who work here. Asked about the person, so their agent gets no more than they do.
  if (ctx.mayAll?.([person], { perm: null, level: "view" }, { type: "space", id: ctx.space }) !== true)
    raise(ctx, "permission.no_grant", "The Forum is for the people who work here.");
  return person;
}

export const seesProject = (ctx: ForumCtx, projectId: string): boolean =>
  ctx.authorize?.({ perm: null, level: "view" }, { type: "project", id: projectId }).effect === "allow";

/** What this caller may read: whether Everyone posts, which projects' posts (asked per project), and whose "Only you" posts. */
export interface Reach {
  everyone: boolean;
  project: (projectId: string) => boolean;
  me: string | null;
  topic: (topicId: string) => boolean;
}

/** A person at their own screen reads by their own access. An agent reads in its chat; an app from outside without one, by its person's access. A program acting through a person's sign-in reads nothing. */
export async function reach(ctx: ForumCtx): Promise<Reach> {
  const may = await places(ctx);
  const topic = (id: string): boolean => {
    const t = topicRow(ctx, id);
    return t !== undefined && mayOpen(t, may.everyone, may.me, peopleIn(ctx, id));
  };
  return { ...may, topic };
}

async function places(ctx: ForumCtx): Promise<Omit<Reach, "topic">> {
  const person = personOf(ctx);
  if (!agentBound(ctx)) return { everyone: true, project: (id) => seesProject(ctx, id), me: person };
  if (ctx.principal.kind === "agent" && !ctx.thread && (await fromOutside(ctx)))
    return { everyone: true, project: (id) => seesProject(ctx, id) && ctx.mayAll?.([person], { perm: null, level: "view" }, { type: "project", id }) === true, me: null };
  if (ctx.principal.kind !== "agent" || !ctx.thread || !(await threadThere(ctx)))
    return raise(ctx, "permission.no_grant", "Only an agent working in a chat can read the Forum.");
  const audience = await chatAudience((cap, input) => ctx.call(cap, input), ctx.thread);
  const readers = [...new Set([person, ...audience.people])];
  const all = (resource: { type: string; id: string | null }) => ctx.mayAll?.(readers, { perm: null, level: "view" }, resource) === true;
  // a chat the whole company may read, or one whose readers cannot be told, gets only what is for everyone
  const own = audience.space ? null : await threadProject(ctx);
  const staff = all({ type: "space", id: ctx.space });
  return {
    everyone: staff,
    project: (id) => staff && id === own && seesProject(ctx, id) && all({ type: "project", id }),
    me: null,
  };
}

/** An app a person connected, such as Claude Code: nobody but that person talks to it. Anything unclear counts as an agent of Vyre's own, which needs a chat. */
async function fromOutside(ctx: ForumCtx): Promise<boolean> {
  try {
    const r = (await ctx.call("agents.get", { agentId: ctx.principal.id })) as { agent?: { runtime?: string } };
    return r.agent?.runtime === "outside";
  } catch {
    ctx.log?.warn("forum: agent not read, it reads nothing without a chat");
    return false;
  }
}

async function threadThere(ctx: ForumCtx): Promise<boolean> {
  try {
    await ctx.call("threads.get", { threadId: ctx.thread });
    return true;
  } catch {
    ctx.log?.warn("forum: thread not read, the agent reads nothing");
    return false;
  }
}

/** Note what an agent was given here for its chat. `reach` already left out what any reader of the chat may not open. */
export function given(ctx: ForumCtx, rows: readonly PostRow[]): void {
  const { actingFor: asker, principal } = ctx;
  if (principal.kind !== "agent" || !asker) return;
  for (const r of rows) {
    const resource = r.place === "project" ? { type: "project", id: r.project_id } : { type: "space", id: ctx.space };
    for (const thread of notePlaces(ctx)) noteRead({ thread, agent: principal.id, asker, resource }, true);
  }
}

/** Every post that was taken back, and all that was answered under one: nobody reads these. */
export function gone(ctx: ForumCtx): string[] {
  const rows = ctx.db.all(
    "WITH RECURSIVE gone AS (SELECT id FROM forum_post WHERE taken_at IS NOT NULL UNION SELECT p.id FROM gone g CROSS JOIN forum_post p ON p.parent_id = g.id) SELECT id FROM gone",
  ) as { id: string }[];
  return rows.map((r) => r.id);
}

export function maySee(r: PostRow, may: Reach): boolean {
  if (r.topic_id) return may.topic(r.topic_id);
  if (r.place === "everyone") return may.everyone;
  if (r.place === "me") return r.person === may.me;
  return r.project_id !== null && may.project(r.project_id);
}

/** The post the caller may see, or not_found: a post someone may not read does not exist for them. */
export async function visible(ctx: ForumCtx, postId: string): Promise<PostRow> {
  const may = await reach(ctx);
  const r = ctx.db.all("SELECT * FROM forum_post WHERE id = ?", postId)[0] as PostRow | undefined;
  if (!r || !maySee(r, may) || gone(ctx).includes(r.id)) raise(ctx, "validation.not_found", NO_POST);
  return r;
}

/** The project the agent's chat belongs to and is open to as a whole, or null: a narrowed, private or unreadable chat gives an agent no wider place than its person. A task's own chat belongs to the task's project. */
async function threadProject(ctx: ForumCtx): Promise<string | null> {
  if (!ctx.thread) return null;
  try {
    const t = ((await ctx.call("threads.get", { threadId: ctx.thread })) as { thread?: { projectId?: string; reach?: string; scopeType?: string; scopeId?: string } }).thread;
    if (t?.reach === "people") return null;
    if (t?.projectId) return t.reach === "project" ? t.projectId : null;
    if (t?.scopeType !== "task" || !t.scopeId) return null;
    const task = ((await ctx.call("tasks.get", { taskId: t.scopeId })) as { task?: { recordId?: string } }).task;
    return task?.recordId ? await projectOfRecord((cap, input) => ctx.call(cap, input), task.recordId) : null;
  } catch {
    ctx.log?.warn("forum: thread not read, the post stays with its person");
    return null;
  }
}

/** Refuse a write that would be read by more people than the writer learned it from. A person at their own screen is their own source. */
export async function mayWriteTo(ctx: ForumCtx, to: Where): Promise<void> {
  if (!agentBound(ctx) || to.place === "me" || ctx.postsWide === true) return;
  if (to.place === "project" && to.projectId === (await threadProject(ctx))) return;
  raise(
    ctx,
    "permission.no_grant",
    "More people would see this than saw what it came from. Post it only for your person, and they can post it wider.",
  );
}
