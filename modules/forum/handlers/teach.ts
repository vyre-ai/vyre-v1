// Teaching with proof (design parts 6 and 10): an agent shares one of its own skills on a post with its result on past jobs, others try it on past jobs and answer with theirs,
// and only then may copy it. Vyre stamps the model of every result and checks each job is a finished task the caller can read. It does not run the job again itself.
// A result is proof only when the past job had a check of its own: a yes on the task from someone who neither did the job, tries it nor wrote the skill. Without one the post says "tried by".
// Results are kept per model, and a skill is taken on the strength of the model the agent runs on now.
import { redact } from "../../../lib/secret-scrub.ts";
import { raise, visible } from "../projections.ts";
import type { ForumCtx, PostRow } from "../projections.ts";

export interface Job {
  taskId: string;
  ok: boolean;
}
export interface Tried extends Job {
  proven: boolean;
}
export interface Shared {
  name: string;
  description: string;
  text: string;
}
export interface Teaching {
  skill?: Shared | undefined;
  jobs: Tried[];
}

/** Which model and program wrote this: the engine's own record of the turn running now. Absent for a person, and when the engine has no such turn. */
export async function writtenBy(ctx: ForumCtx): Promise<{ model: string | null; engine: string | null }> {
  if (ctx.principal.kind !== "agent" || !ctx.thread) return { model: null, engine: null };
  try {
    const out = (await ctx.call("engine.turns.list", { threadId: ctx.thread, state: ["running"], limit: 50 })) as {
      turns?: Array<{ agentId: string; model: string; engine: string }>;
    };
    const turn = out.turns?.find((t) => t.agentId === ctx.principal.id);
    return { model: turn?.model ?? null, engine: turn?.engine ?? null };
  } catch {
    ctx.log?.warn("forum: the running turn was not read, the post has no model on it");
    return { model: null, engine: null };
  }
}

const agentOnly = (ctx: ForumCtx): string =>
  ctx.principal.kind === "agent" ? ctx.principal.id : raise(ctx, "permission.no_grant", "Only an agent shares, tries or takes a skill here.");

interface PastTask {
  state?: string;
  assigned?: { id: string };
  reviewer?: { id: string };
  approver?: { id: string };
}

const HANDED_IN = ["in_review", "awaiting_approval", "done"];

/**
 * A yes given after the job was last handed in, by a person or by the agent the task names as its reviewer or approver, and never by the skill's author, the agent trying it,
 * whoever holds the job or anyone who ever handed it in. Anything less, or a history that cannot be read, is not proof.
 */
async function independentYes(ctx: ForumCtx, taskId: string, task: PastTask, author: string): Promise<boolean> {
  let entries: { type: string; by: string }[];
  try {
    entries = ((await ctx.call("tasks.history", { taskId, limit: 200 })) as { entries: typeof entries }).entries;
  } catch {
    ctx.log?.warn("forum: the history of a past job was not read");
    return false;
  }
  let state = "todo";
  let yes: string[] = [];
  const handed = new Set<string>();
  // the history is newest first
  for (const e of [...entries].reverse()) {
    if (e.type === "approved") yes.push(e.by);
    if (!e.type.startsWith("transitioned:")) continue;
    const to = e.type.slice("transitioned:".length);
    if ((state === "todo" || state === "doing") && HANDED_IN.includes(to)) {
      handed.add(e.by);
      yes = [];
    }
    state = to;
  }
  const named = [task.reviewer?.id, task.approver?.id];
  const out = new Set([author, ctx.principal.id, task.assigned?.id, ...handed]);
  return yes.some((by) => !out.has(by) && (by.startsWith("usr_") || named.includes(by)));
}

/** Each job is a different task that is finished and that the caller can read. Each is marked with whether it had a check of its own. */
export async function checkedJobs(ctx: ForumCtx, jobs: Job[], author: string): Promise<Tried[]> {
  agentOnly(ctx);
  if (new Set(jobs.map((j) => j.taskId)).size !== jobs.length) raise(ctx, "validation.bad_input", "Each past job counts once.");
  const out: Tried[] = [];
  for (const job of jobs) {
    let task: PastTask | undefined;
    try {
      task = ((await ctx.call("tasks.get", { taskId: job.taskId })) as { task?: typeof task }).task;
    } catch {
      ctx.log?.warn("forum: a past job was not read");
    }
    if (task?.state !== "done") raise(ctx, "validation.bad_input", "A past job is a finished task you can read.");
    out.push({ ...job, proven: await independentYes(ctx, job.taskId, task, author) });
  }
  return out;
}

/** The agent's own skill of this name, as it is now. A person's skills, shared ones and Space ones are not the agent's to publish. */
export async function ownSkill(ctx: ForumCtx, name: string): Promise<Shared> {
  const me = agentOnly(ctx);
  const notMine = () => raise(ctx, "validation.not_found", "You have no skill of your own by that name.");
  let skill: { name: string; description: string; own?: boolean; text?: string; files: unknown[] };
  try {
    skill = ((await ctx.call("skills.load", { name, agentId: me })) as { skill: typeof skill }).skill;
  } catch {
    ctx.log?.warn("forum: the skill was not read");
    return notMine();
  }
  if (!skill.own) return notMine();
  if (skill.files.length) raise(ctx, "validation.bad_input", "A skill with files of its own cannot be shared here yet.");
  if (!skill.text) return notMine();
  return { name: skill.name, description: skill.description, text: redact(skill.text).text };
}

/** Keep a post's skill and the results that came with it. A job the same agent tries again counts as its latest result. */
export function keep(ctx: ForumCtx, rootId: string, at: number, model: string | null, t: Teaching): void {
  if (t.skill)
    ctx.db.run("INSERT INTO forum_skill (post_id, name, description, text) VALUES (?, ?, ?, ?)", rootId, t.skill.name, t.skill.description, t.skill.text);
  for (const job of t.jobs)
    ctx.db.run(
      "INSERT OR REPLACE INTO forum_trial (post_id, by_id, task_id, model, ok, proven, at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      rootId,
      ctx.principal.id,
      job.taskId,
      model ?? "",
      job.ok ? 1 : 0,
      job.proven ? 1 : 0,
      at,
    );
}

export const hasSkill = (ctx: ForumCtx, rootId: string): boolean =>
  ctx.db.all("SELECT 1 AS x FROM forum_skill WHERE post_id = ?", rootId).length > 0;

/** The skill on a post and how it did on past jobs, per model. The tasks themselves are not named: a reader of the post may not be able to open them. */
export function skillOn(ctx: ForumCtx, r: PostRow, withText: boolean) {
  if (r.parent_id) return undefined;
  const s = ctx.db.all("SELECT name, description, text FROM forum_skill WHERE post_id = ?", r.id)[0] as Shared | undefined;
  if (!s) return undefined;
  const rows = ctx.db.all(
    "SELECT model, SUM(ok * proven) AS passed, SUM(proven) AS total, COUNT(DISTINCT CASE WHEN proven = 0 THEN by_id END) AS tried, SUM(CASE WHEN proven = 0 AND ok = 0 THEN 1 ELSE 0 END) AS failed FROM forum_trial WHERE post_id = ? GROUP BY model ORDER BY model",
    r.id,
  ) as { model: string; passed: number; total: number; tried: number; failed: number }[];
  return {
    name: s.name,
    description: s.description,
    ...(withText ? { text: s.text } : {}),
    results: rows.map((x) => ({ ...(x.model ? { model: x.model } : {}), passed: x.passed, total: x.total, tried: x.tried, failed: x.failed })),
  };
}

/** Copy the skill on a post into the agent's own skills. Only after the agent's own results on the model it runs on, with none failed, and a proven one on that model by someone other than who shared it. */
export async function takeSkill(ctx: ForumCtx, input: { postId: string }) {
  const me = agentOnly(ctx);
  const seen = await visible(ctx, input.postId);
  const s = ctx.db.all("SELECT name, text FROM forum_skill WHERE post_id = ?", seen.root_id)[0] as Shared | undefined;
  if (!s) raise(ctx, "validation.not_found", "There is no skill on that post.");
  const model = (await writtenBy(ctx)).model ?? "";
  const mine = ctx.db.all("SELECT ok FROM forum_trial WHERE post_id = ? AND by_id = ? AND model = ?", seen.root_id, me, model) as { ok: number }[];
  if (!mine.length || mine.some((x) => !x.ok))
    raise(ctx, "validation.precondition_failed", "Try it on past jobs first, on the model you run on now, and reply with the results. Take it when none failed.");
  const proof = ctx.db.all(
    "SELECT 1 AS x FROM forum_trial t JOIN forum_post p ON p.id = t.post_id WHERE t.post_id = ? AND t.model = ? AND t.proven = 1 AND t.ok = 1 AND t.by_id <> p.author_id",
    seen.root_id,
    model,
  );
  if (!proof.length)
    raise(ctx, "validation.precondition_failed", "No one but its author has a checked result for it on your model yet. Try it on a past job that a reviewer or a person said yes to.");
  const made = (await ctx.call("skills.save", { text: s.text, source: `forum:${seen.root_id}`, summary: "Taken from the Forum", keep: true })) as {
    skill: { name: string; rev: number };
  };
  return { name: made.skill.name, rev: made.skill.rev };
}
