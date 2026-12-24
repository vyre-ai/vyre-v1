// What every schedule of one automation would do now, put together. Starts nothing.
import type { AutoCtx, Automation } from "../projections.ts";
import { START_GRACE_MS } from "./missed.ts";
import type { Remembered } from "./remember.ts";
import { planSchedule } from "./schedule.ts";
import type { AutomationSchedule, SchedulePlan, TickPlan } from "./schedule.ts";
import { claimedTickIds, lastClaimedAt } from "./state.ts";

export interface Planned {
  item: Remembered;
  schedule: AutomationSchedule;
  plan: SchedulePlan;
}

/** What each schedule of one automation would do now. What cannot be read is noted, the others go on. */
export function planAll(
  ctx: AutoCtx,
  automation: Automation,
  items: readonly Remembered[],
  requestKeys: ReadonlySet<string>,
  active: number,
): { planned: Planned[]; unreadable: { plan: string; message?: string }[] } {
  const planned: Planned[] = [];
  const unreadable: { plan: string; message?: string }[] = [];
  const last = lastClaimedAt(ctx.db, automation.id);
  const started = claimedTickIds(ctx.db, automation.id);
  let waiting = 0;
  for (const item of items) {
    if (!item.schedule) {
      unreadable.push({ plan: item.plan });
      continue;
    }
    const out = planSchedule(item.schedule, {
      now: ctx.now(),
      cursor: item.cursor,
      startedTickIds: started,
      ...(last === undefined ? {} : { lastStartedAt: last }),
      activeRunCount: active + waiting,
      openRequestKeys: requestKeys,
      ownerId: automation.ownerId,
      sharedRecipientIds: automation.followers,
      // a start that failed is tried again for a while, whatever the rule for missed times
      ...(item.trying === undefined ? {} : { onTimeMs: START_GRACE_MS }),
    });
    if (!out.ok) {
      unreadable.push({ plan: item.plan, message: out.message });
      continue;
    }
    waiting += out.plan.ticks.length;
    planned.push({ item, schedule: item.schedule, plan: out.plan });
  }
  return { planned, unreadable };
}

export const overCap = (p: Planned): boolean => p.plan.paused && p.plan.pausedReason === "backfill_over_cap";

/** Everything that is due, in order of time. Two schedules at the same time start one run. */
export function dueTicks(planned: readonly Planned[]): { tick: TickPlan; cron: string }[] {
  const byId = new Map<string, { tick: TickPlan; cron: string }>();
  for (const p of planned)
    for (const tick of p.plan.ticks) if (!byId.has(tick.tickId)) byId.set(tick.tickId, { tick, cron: p.schedule.cron });
  return [...byId.values()].sort((a, b) => a.tick.fireAt - b.tick.fireAt);
}
