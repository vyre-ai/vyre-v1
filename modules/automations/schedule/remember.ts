// How far the clock got in each schedule an automation has now. A schedule it did not have before starts here.
import type { AutoCtx, Automation } from "../projections.ts";
import { schedulesOf } from "./config.ts";
import type { ScheduleRead } from "./config.ts";
import { clearMissed, START_GRACE_MS } from "./missed.ts";
import { addCursor, cursorsOf, dropCursor, readState, saveRequestOpen, saveUpdated } from "./state.ts";
import type { ScheduleState } from "./state.ts";

export type Remembered = ScheduleRead & { cursor: number; trying?: number };

/** `from` is where an automation starts that the clock never saw. */
export function remember(ctx: AutoCtx, automation: Automation, from: number): Remembered[] {
  const known = new Map(cursorsOf(ctx.db, automation.id).map((c) => [c.plan, c]));
  const items = schedulesOf(automation);
  const now = new Set(items.map((item) => item.plan));
  for (const plan of known.keys()) {
    if (now.has(plan)) continue;
    dropCursor(ctx.db, automation.id, plan);
    clearMissed(ctx.db, automation.id, plan);
  }
  const old = readState(ctx.db, automation.id);
  const out = items.map((item, i) => {
    const had = known.get(item.plan);
    if (had) return { ...item, ...had };
    // the clock knew this automation, but not this schedule: it is new since the last change
    const later = known.size > 0 || old ? automation.updatedAt : from;
    const cursor = old?.beforeUpdate ? firstCursor(ctx, old, item, i === 0) : later;
    addCursor(ctx.db, automation.id, item.plan, cursor);
    return { ...item, cursor };
  });
  if (old?.beforeUpdate) {
    if (old.requestOpen) saveRequestOpen(ctx.db, automation.id, items[0]?.plan, ctx.now());
    saveUpdated(ctx.db, automation.id);
  }
  // without any schedule there is nothing left to ask
  if (old?.requestOpen && items.length === 0) saveRequestOpen(ctx.db, automation.id, undefined, ctx.now());
  return out;
}

/**
 * An automation from before the clock knew schedules apart had one place in time, for its first schedule only.
 * What waits for its owner's choice keeps that place, and so does "run once", which makes one run at most, and
 * "run each missed time" with both limits saved: that one did run before, without them it was stuck.
 * Anything else may have been stuck for months: only a time that was due just now still runs.
 */
function firstCursor(ctx: AutoCtx, old: ScheduleState, item: ScheduleRead, first: boolean): number {
  const missed = item.schedule?.missed;
  const c = item.trigger.config;
  const caughtUp = missed === "backfill_each_tick" && typeof c?.["cap"] === "number" && typeof c["lookbackMs"] === "number";
  if (first && (old.requestOpen || missed === "run_once" || caughtUp)) return old.cursor;
  return Math.max(old.cursor, ctx.now() - START_GRACE_MS);
}
