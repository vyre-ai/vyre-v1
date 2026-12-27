// Trouble (2.0, part 18): when an automation that is on fails, its keeper says so once, and again at the third time in a row, then nothing until it has worked again or was changed. Here: whether there is something to say.
// The words and the chat are the chat module's (chat.automation_trouble).
import { failuresInRow } from "../failures.ts";
import { ONE, nameTold } from "../name-told.ts";
import { keeperOf } from "../overview.ts";
import { emitAuto, findAutomation } from "../projections.ts";
import type { AutoCtx, Automation, Db } from "../projections.ts";
import { loadRunPlan } from "./triggers.ts";

/** This many failures in a row is said again: one was not enough to get it repaired. */
const AGAIN_AT = 3;

export interface RunEnded {
  name?: string;
  payload: { runId?: unknown; code?: unknown; message?: unknown };
}

export function rememberMadeIn(db: Db, automationId: string, thread: string | undefined): void {
  if (thread) db.run("INSERT OR REPLACE INTO automations_made_in (automation_id, thread) VALUES (?, ?)", automationId, thread);
}

const madeInOf = (db: Db, automationId: string): string | undefined =>
  (db.all("SELECT thread FROM automations_made_in WHERE automation_id = ?", automationId)[0] as { thread: string } | undefined)?.thread;

export async function onRunEnded(ctx: AutoCtx, event: RunEnded): Promise<void> {
  const plan = typeof event.payload.runId === "string" ? loadRunPlan(ctx, event.payload.runId) : undefined;
  // a try-out is watched by the person who pressed it, and is not the automation failing
  if (!plan || plan.link.test) return;
  const a = findAutomation(ctx.db, plan.link.automationId);
  if (!a) return;
  if (event.name === "run.succeeded") {
    ctx.db.run("DELETE FROM automations_trouble WHERE automation_id = ?", a.id);
    return a.status === "on" ? sayAnswered(ctx, a, plan) : undefined;
  }
  // one that is off or paused was run by hand, or has already said why it stopped
  if (a.status !== "on") return;
  const failures = failuresInRow(ctx.db, a) + 1;
  ctx.db.run("INSERT OR REPLACE INTO automations_trouble (automation_id, version, failures) VALUES (?, ?, ?)", a.id, a.version, failures);
  if (failures !== 1 && failures !== AGAIN_AT) return;
  const agentId = keeperOf(a);
  const madeIn = madeInOf(ctx.db, a.id);
  emitAuto(ctx, "automation.trouble", a.id, {
    name: await nameTold(ctx, a, ONE),
    runId: event.payload.runId,
    ownerId: a.ownerId,
    shared: a.kind === "space",
    failures,
    code: typeof event.payload.code === "string" ? event.payload.code : "",
    ...(typeof event.payload.message === "string" ? { message: event.payload.message } : {}),
    ...(agentId ? { agentId } : {}),
    ...(madeIn ? { madeIn } : {}),
  });
}

/** Its last step was an AI, so nothing took the answer on: somebody has to be told. A step that ran after it did. */
async function sayAnswered(ctx: AutoCtx, a: Automation, plan: NonNullable<ReturnType<typeof loadRunPlan>>): Promise<void> {
  const { runId, trigger } = plan.link;
  const { steps } = (await ctx.call!("runs.steps", { runId, limit: 500 })) as { steps: { step: string; state: string }[] };
  const last = steps.filter((s) => s.state === "succeeded").at(-1);
  const node = plan.definition.nodes.find((n) => n.id === last?.step);
  if (node?.key !== "ai") return;
  emitAuto(ctx, "automation.answered", a.id, {
    runId,
    step: node.id,
    ownerId: a.ownerId,
    shared: a.kind === "space",
    trigger,
    agentId: keeperOf({ definition: { ...plan.definition, nodes: [node] }, createdBy: a.createdBy }),
    madeIn: madeInOf(ctx.db, a.id),
  });
}
