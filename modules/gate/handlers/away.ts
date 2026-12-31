// A held request the person put away (its task is snoozed) does not run out while it is away: not at its timeout and not at the 7 days. Its clock starts again, so it has its full time once it is brought back.
import type { GateCtx, Hold } from "../projections.ts";
import { holdsWhere, saveHold } from "../projections.ts";

const HOUR = 3_600_000;

/** True when the hold waits because its request is put away; its timeout is then set again from now. */
export async function waitsWhileAway(ctx: GateCtx, h: Hold): Promise<boolean> {
  if (!ctx.call || !h.taskId) return false;
  let until: number | undefined;
  try {
    until = ((await ctx.call("tasks.get", { taskId: h.taskId })) as { task?: { snoozedUntil?: number } }).task?.snoozedUntil;
  } catch (e) {
    ctx.log?.warn("gate.away_unread", { holdId: h.id, error: e instanceof Error ? e.message : "unknown" });
    return false;
  }
  if (until === undefined || until <= ctx.now()) return false;
  await restartClock(ctx, h);
  return true;
}

/** The hold gets its full time from now. */
export async function restartClock(ctx: GateCtx, h: Hold): Promise<void> {
  h.expiresAt = ctx.now() + h.rule.afterHours * HOUR;
  if (ctx.schedule) {
    try {
      h.expireSchedule = await ctx.schedule(h.expiresAt, "gate.expire", { holdId: h.id });
    } catch (e) {
      // the sweep applies it
      ctx.log?.warn("gate.away_no_timer", { holdId: h.id, error: e instanceof Error ? e.message : "unknown" });
    }
  }
  saveHold(ctx.db, h);
}

/** A request brought back from being put away: each call held on it starts its time again, so it does not run out while being read. */
export async function restartClocksOfTask(ctx: GateCtx, taskId: string): Promise<string[]> {
  const back: string[] = [];
  for (const h of holdsWhere(ctx.db, "state = 'held'")) {
    if (h.taskId !== taskId || h.sendingAt !== undefined) continue;
    await restartClock(ctx, h);
    back.push(h.id);
  }
  return back;
}

/** The card was set aside: each call held on it says so, for the agent that made it. Nothing is answered and the call stays held. */
export function tellSetAside(ctx: GateCtx, taskId: string): string[] {
  const told: string[] = [];
  for (const h of holdsWhere(ctx.db, "state = 'held'")) {
    if (h.taskId !== taskId) continue;
    ctx.emit("gate.set_aside", `task/${taskId}`, { holdId: h.id, taskId, capName: h.capName, ...(h.principal.kind === "agent" ? { agentId: h.principal.id } : {}), ...(h.actingFor ? { actingFor: h.actingFor } : {}) });
    told.push(h.id);
  }
  return told;
}
