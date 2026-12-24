// Planned times that passed without a run. Whatever the reason, the list shows them and the owner is told once, until a planned run starts again (lead, 24 Dec).
import { ONE, nameTold } from "../name-told.ts";
import { keeperOf } from "../overview.ts";
import { emitAuto } from "../projections.ts";
import type { AutoCtx, Automation, Db } from "../projections.ts";

/** A start that fails is tried again every minute, so it is only missed when it stays that way this long. */
export const START_GRACE_MS = 5 * 60_000;

const WHY = {
  late: "Vyre was not running or was too busy at that time",
  busy: "the run before it was still going",
  not_started: "it could not be started",
  unreadable: "its time, time zone or limits are not valid",
  license: "there was no active Vyre license",
} as const;
export type MissedReason = keyof typeof WHY;

interface Row {
  plan: string;
  count: number;
  last_at: number | null;
  reason: MissedReason;
  counted_to: number;
  told: number;
}
export interface Missed {
  count: number;
  lastAt?: number;
  reason: MissedReason;
  why: string;
}

/** Planned times of one schedule that passed, oldest first, and why. */
export interface MissedNote {
  plan: string;
  times: readonly number[];
  reason: MissedReason;
}

const rowsOf = (db: Db, id: string): Row[] =>
  db.all("SELECT plan, count, last_at, reason, counted_to, told FROM automations_missed WHERE automation_id = ?", id) as Row[];

/** All its schedules together. The reason is the one somebody has to repair, else the newest. */
export function missedOf(db: Db, id: string): Missed | undefined {
  const rows = rowsOf(db, id).sort((a, b) => (b.last_at ?? Infinity) - (a.last_at ?? Infinity));
  const first = rows[0];
  if (!first) return undefined;
  const lastAt = Math.max(...rows.map((r) => r.last_at ?? 0));
  return {
    count: rows.reduce((n, r) => n + r.count, 0),
    ...(lastAt === 0 ? {} : { lastAt }),
    reason: first.reason,
    why: WHY[first.reason],
  };
}

/** For one schedule, or without a plan for every schedule it has. */
export function clearMissed(db: Db, id: string, plan?: string): void {
  db.run("DELETE FROM automations_missed WHERE automation_id = ? AND plan = COALESCE(?, plan)", id, plan ?? null);
}

/** It can be read again: that is no longer the reason. */
export function clearUnreadable(db: Db, id: string, plan: string): void {
  db.run("DELETE FROM automations_missed WHERE automation_id = ? AND plan = ? AND reason = 'unreadable'", id, plan);
}

/** Count these times, each one once, and tell the owner when this is new. A plan that cannot be read has no times to count. */
export async function noteMissed(ctx: AutoCtx, a: Automation, notes: readonly MissedNote[]): Promise<void> {
  const rows = rowsOf(ctx.db, a.id);
  const told = new Set(rows.filter((r) => r.told === 1).map((r) => r.reason));
  const counted = new Set<number>();
  const news = new Set<MissedReason>();
  for (const { plan, times, reason } of notes) {
    const had = rows.find((r) => r.plan === plan);
    // the same time in two schedules is one run that did not come
    const fresh = times.filter((t) => t > (had?.counted_to ?? 0) && !counted.has(t));
    if (fresh.length === 0 && (had || reason !== "unreadable")) continue;
    for (const t of fresh) counted.add(t);
    const last = fresh[fresh.length - 1] ?? null;
    // about the license its owner has one item in Needs you for everything it stops (lib/license-skip.ts), so that is not told here
    const tellNow = had?.told !== 1 && reason !== "license";
    ctx.db.run(
      "INSERT OR REPLACE INTO automations_missed (automation_id, plan, count, last_at, reason, counted_to, told) VALUES (?, ?, ?, ?, ?, ?, ?)",
      a.id,
      plan,
      (had?.count ?? 0) + fresh.length,
      last,
      reason,
      last ?? 0,
      had?.told === 1 || tellNow ? 1 : 0,
    );
    if (tellNow && !told.has(reason)) news.add(reason);
  }
  for (const reason of news) await tell(ctx, a, reason);
}

/** Without how many and when: that says when it runs, and not everybody who reads the log may know. The list says it to those who may. */
async function tell(ctx: AutoCtx, a: Automation, reason: MissedReason): Promise<void> {
  const agentId = keeperOf(a);
  const madeIn = (ctx.db.all("SELECT thread FROM automations_made_in WHERE automation_id = ?", a.id) as { thread: string }[])[0];
  emitAuto(ctx, "automation.time_missed", a.id, {
    name: await nameTold(ctx, a, ONE),
    ownerId: a.ownerId,
    shared: a.kind === "space",
    reason,
    why: WHY[reason],
    ...(agentId ? { agentId } : {}),
    ...(madeIn ? { madeIn: madeIn.thread } : {}),
  });
}
