// engine.jobs.read (the agent's job_steps tool): the steps of the jobs an agent finished for the person in this chat, so "keep this" can become a skill or an automation without waiting for the third time.
// The list is written as a turn ends (agent/src/turn-engine/jobs.ts) and keeps only what is needed to repeat a step (step-input.ts).
import { jobKey, readJobs } from "../../agent/src/turn-engine/jobs.ts";
import type { Job } from "../../agent/src/turn-engine/jobs.ts";
import { actorOf, raise, sqlJournal } from "./projections.ts";
import type { EngineCtx } from "./projections.ts";

const NEXT =
  "To keep one as a skill, call skill_save with text that starts with a name and a description between --- lines, then the steps. To run it on a clock or when something happens, call automations_draft_propose. Turn what changes each time into something the skill asks for or looks up. \"<left out>\" and \"<value>\" mark what is not kept (anything typed or written, and a command's values): ask the person for it or look it up when the job runs. Never write a secret or the text of a message into either.";
const NONE =
  "No finished job of yours is on record in this chat (jobs are kept 7 days). Write the skill from what the chat shows, or ask the person which steps they mean.";

/** Only an agent, for itself and the person it works for now: what a job's steps were given is its asker's alone. */
export function jobSteps(ctx: EngineCtx, input: { threadId: string }): { jobs: Job[]; next: string } {
  const person = actorOf(ctx);
  if (ctx.principal.kind !== "agent" || person === ctx.principal.id)
    raise(ctx, "permission.no_grant", "Only an agent that works for a person reads the steps of its jobs.", { reason: "agent_only" });
  if (ctx.thread !== input.threadId)
    raise(ctx, "permission.no_grant", "Ask in the chat you work in now: leave threadId out and it is filled in.", { reason: "other_chat" });
  const jobs = readJobs(sqlJournal(ctx.db, ctx.now), jobKey(input.threadId, ctx.principal.id, person));
  return { jobs, next: jobs.length > 0 ? NEXT : NONE };
}
