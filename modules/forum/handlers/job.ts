// A post as a job: a person makes an ordinary task of a post. Taking, handing on and checking are the task's own.
import { agentBound } from "../../../lib/redact.ts";
import { personOf, raise, visible } from "../projections.ts";
import type { ForumCtx, PostRow } from "../projections.ts";
import { topicRow } from "../topics.ts";
import { announce } from "./announce.ts";

type Who = { kind: string; id: string };
interface Task { id?: string; state?: string; title?: string; assigned?: Who; reviewer?: Who; approver?: Who }
type Row = PostRow & { job_task_id: string | null; job_by: string | null };

/** The job of a post as the caller may read it, or nothing. A caller who may not open the task learns nothing about it. */
export async function jobUnder(ctx: ForumCtx, taskId: string | null) {
  if (!taskId) return null;
  try {
    const { task } = (await ctx.call("tasks.get", { taskId })) as { task?: Task };
    if (!task?.state || !task.assigned) return null;
    const checker = task.reviewer ?? task.approver;
    const who = (w: Who) => ({ kind: w.kind, id: w.id });
    return { taskId, title: task.title ?? "", state: task.state, assigned: who(task.assigned), ...(checker ? { checker: who(checker) } : {}) };
  } catch {
    return null;
  }
}

export async function makeJob(ctx: ForumCtx, input: { postId: string; agentId?: string; checkerAgentId?: string }) {
  // an agent never turns words it read into work for another one: the person presses
  if (agentBound(ctx)) raise(ctx, "permission.no_grant", "Only a person can make a post into a job.");
  const person = personOf(ctx);
  const r = (await visible(ctx, input.postId)) as Row;
  const topic = r.topic_id ? topicRow(ctx, r.topic_id) : undefined;
  // a task has no list of readers of its own, so words for a few named people are not copied into one
  if (topic && topic.audience !== "everyone") raise(ctx, "validation.precondition_failed", "A post in a closed topic cannot be a job yet.");
  const have = await jobUnder(ctx, r.job_task_id);
  if (have && have.state !== "canceled") return { job: have };
  if (r.job_task_id && !have && r.job_by !== person) raise(ctx, "validation.precondition_failed", "This post is already a job.");

  let recordId: string | undefined;
  if (r.place === "project" && r.project_id) {
    recordId = ((await ctx.call("projects.get", { projectId: r.project_id })) as { project?: { recordId?: string } }).project?.recordId;
    if (!recordId) raise(ctx, "validation.precondition_failed", "The project of this post could not be read.");
  }
  const line = r.body.split("\n")[0]?.trim() ?? "";
  const title = line.length > 100 ? `${line.slice(0, 99)}…` : line || "A job from the Forum";
  const { task } = (await ctx.call("tasks.create", {
    title,
    // a second press before the first is written down gets the same task; a called off job gets a new one
    idempotencyKey: `forum.job:${r.id}:${r.job_task_id ?? "first"}`,
    summary: [r.body, r.more].filter(Boolean).join("\n\n"),
    assigned: input.agentId ? { kind: "agent", id: input.agentId } : { kind: "person", id: person },
    ...(input.checkerAgentId ? { reviewer: { kind: "agent", id: input.checkerAgentId } } : {}),
    ...(recordId ? { recordId } : {}),
  })) as { task: Task & { id: string } };
  ctx.db.run("UPDATE forum_post SET job_task_id = ?, job_by = ?, active_at = ? WHERE id = ?", task.id, person, ctx.now(), r.id);
  announce(ctx, r, "forum.reacted");
  return { job: await jobUnder(ctx, task.id) ?? raise(ctx, "validation.precondition_failed", "The job was made, but it cannot be read.") };
}
