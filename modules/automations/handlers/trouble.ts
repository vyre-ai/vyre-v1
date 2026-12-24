// Trouble (2.0, part 18): when an automation that is on fails, its keeper says so once, and again at the third time in a row, then nothing until it has worked again or was changed. Here: whether there is something to say.
// The words and the chat are the chat module's (chat.automation_trouble).
import { failuresInRow } from "../failures.ts";
import { ONE, nameTold } from "../name-told.ts";
import { keeperOf } from "../overview.ts";
import { emitAuto, findAutomation } from "../projections.ts";
import type { AutoCtx, Db } from "../projections.ts";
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

export async function onRunEnded(ctx: AutoCtx, event: RunEnded): Promise<void> {
  const plan = typeof event.payload.runId === "string" ? loadRunPlan(ctx, event.payload.runId) : undefined;
  // a try-out is watched by the person who pressed it, and is not the automation failing
  if (!plan || plan.link.test) return;
  const a = findAutomation(ctx.db, plan.link.automationId);
  if (!a) return;
  if (event.name === "run.succeeded") return void ctx.db.run("DELETE FROM automations_trouble WHERE automation_id = ?", a.id);
  // one that is off or paused was run by hand, or has already said why it stopped
  if (a.status !== "on") return;
  const failures = failuresInRow(ctx.db, a) + 1;
  ctx.db.run("INSERT OR REPLACE INTO automations_trouble (automation_id, version, failures) VALUES (?, ?, ?)", a.id, a.version, failures);
  if (failures !== 1 && failures !== AGAIN_AT) return;
  const agentId = keeperOf(a);
  const madeIn = ctx.db.all("SELECT thread FROM automations_made_in WHERE automation_id = ?", a.id)[0] as { thread: string } | undefined;
  emitAuto(ctx, "automation.trouble", a.id, {
    name: await nameTold(ctx, a, ONE),
    runId: event.payload.runId,
    ownerId: a.ownerId,
    shared: a.kind === "space",
    failures,
    code: typeof event.payload.code === "string" ? event.payload.code : "",
    ...(typeof event.payload.message === "string" ? { message: event.payload.message } : {}),
    ...(agentId ? { agentId } : {}),
    ...(madeIn ? { madeIn: madeIn.thread } : {}),
  });
}
