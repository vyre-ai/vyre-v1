// What a card on Home draws besides the number: the goal finish line in words, the stages or tasks it has passed, and the work of each of the last 14 days. Counts and the goal's own words only.
import { ensure, offsetAt } from "../projections.ts";
import type { Goal, GoalsCtx } from "../projections.ts";

const DAY = 86_400_000;

/** Never the source: it names where the number is read from, and a card does not need it. */
export function finishOf(g: Goal): Record<string, unknown> {
  const { kind, line, direction, unit } = g.finish;
  return { kind, line, ...(direction ? { direction } : {}), ...(unit ? { unit } : {}) };
}

/** The stages of a checklist, else the pieces of the plan. One alone is not a row of stops. */
export function stopsOf(g: Goal, tasks: { done: number; total: number }) {
  const items = g.finish.kind === "checklist" ? (g.finish.items ?? []) : [];
  if (items.length >= 2) {
    const next = items.find((i) => i.done !== true);
    return { done: items.filter((i) => i.done === true).length, total: items.length, what: "stages", ...(next ? { now: next.text } : {}) };
  }
  return tasks.total >= 2 ? { done: tasks.done, total: tasks.total, what: "tasks" } : undefined;
}

/** How many things happened on each of the last 14 days of the goal's own zone, today last. Bookkeeping rows do not count. */
export function daysOf(ctx: Pick<GoalsCtx, "db">, g: Goal, now: number, noise: ReadonlySet<string>): number[] {
  ensure(ctx.db);
  const dayOf = (at: number): number => Math.floor((at + offsetAt(at, g.zone)) / DAY);
  const today = dayOf(now);
  const days = new Array<number>(14).fill(0);
  const rows = ctx.db.all("SELECT at, kind FROM goals_activity WHERE goal_id = ? AND at >= ?", g.id, now - 15 * DAY) as Array<{ at: number; kind: string }>;
  for (const r of rows) {
    const i = 13 - (today - dayOf(Number(r.at)));
    if (i >= 0 && i < 14 && !noise.has(String(r.kind))) days[i]!++;
  }
  return days;
}
