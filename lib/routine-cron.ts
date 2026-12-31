// A routine's clock: five fields of numbers, read in the routine's own zone (UTC when it has none). The one reading of it, for saving it, for when it runs next and for what a person is asked before it is saved.
import { nextCron, parseCron as clockCron, type CronSpec } from "./clock.ts";
import { validZone, zoneName } from "./zones.ts";

/**
 * A routine's cron: five fields of numbers, lists, ranges and steps, as the agent skill teaches. Names (mon) and the @daily macros are not routine syntax. Null for anything else.
 * A routine saved on a live Space keeps the meaning this reader always gave it, so three readings stay as they were (and are named in lib/clock-golden-kit.test.ts): a 7 in the weekday field is Sunday
 * (0) wherever it stands, so "0-7" is Sunday only and "7/2" is Sunday, Tuesday, Thursday and Saturday, and "1-7" is refused, and "1/3" counts up to 6 (not to a 7 that would add Sunday); and a "*" inside a list ("1,*") is every value but does not make the field
 * "any day", so the other day field still counts.
 */
export function parseCron(expr: string): CronSpec | null {
  if (!/^[\d*,/\s-]+$/.test(expr)) return null;
  const f = expr.trim().split(/\s+/);
  if (f.length !== 5) return null;
  const inList = (field: string): string =>
    field.includes(",")
      ? field
          .split(",")
          .map((x) => (x === "*" ? "*/1" : x))
          .join(",")
      : field;
  const weekday = f[4]!.replace(/\b7\b/g, "0");
  if ((weekday.match(/\d+/g) ?? []).some((n) => Number(n) > 6)) return null; // no weekday above 6 (7 became 0 above)
  // "1/3" runs from 1 to the end of the field: the end of the weekday field is 6 here, not the 7 the clock reads (it would add Sunday)
  const openStep = (x: string): string => x.replace(/^(\d+)\/(\d+)$/, "$1-6/$2");
  f[2] = inList(f[2]!);
  f[4] = inList(weekday.split(",").map(openStep).join(","));
  return clockCron(f.join(" ")) ?? null;
}

/** The first minute after `after` (an instant) that the expression names on the clock of the zone, as far ahead as a clock looks (a leap day is found); null when there is none (31 February). */
export function nextRun(expr: string, after: number, zone = "UTC"): number | null {
  const spec = parseCron(expr);
  if (!spec) return null;
  const start = after - (after % 60_000) + 60_000;
  return nextCron(spec, zone, start - 1) ?? null;
}

/** The next `n` times after `after`, each the one `nextRun` would give. */
export function nextRuns(expr: string, after: number, n: number, zone = "UTC"): number[] {
  const out: number[] = [];
  for (let at = after; out.length < n; ) {
    const next = nextRun(expr, at, zone);
    if (next === null) break;
    out.push(next);
    at = next;
  }
  return out;
}

/** The longest schedule a routine may hold, spaces collapsed: what a person is asked shows it whole. */
export const MAX_CRON = 60;
/** Is this a zone a routine may keep? A place ("America/New_York") or UTC, never a fixed offset: an offset would not follow the clocks when they change. */
export const routineZone = (zone: unknown): zone is string => validZone(zone) && /^[A-Za-z]/.test(zone);
/** A zone an agent may name: a place, or UTC. "EST" and "Etc/GMT+5" are clocks that never change (and the second is five hours behind), which is not what somebody in New York means. A person's own computer may be set to one, so theirs is not refused. */
export const placeZone = (zone: unknown): zone is string => routineZone(zone) && /^((Etc\/)?UTC$|(?!Etc\/)\w+\/)/i.test(zone);
export const ZONE_PROBLEM = 'That is not a time zone. Name one like "America/New_York".';
export const tidyCron = (cron: string): string => cron.trim().replace(/\s+/g, " ");

/** A one-time alarm farther off than this is a slip; far enough past it the date cannot be written at all. */
const FARTHEST_MS = 3_653 * 86_400_000;

/** Why this one-time alarm cannot be saved, in words; null when it can. One saved switched off may lie in the past: switching it on is another save. */
export function onceProblem(at: unknown, cron: unknown, now: number, enabled = true): string | null {
  if (cron !== undefined) return "A routine has one time or a schedule or something it watches, not two of them.";
  if (typeof at !== "number") return null;
  if (!(at <= now + FARTHEST_MS)) return "That time is too far away. Pick one within the next ten years.";
  return enabled && at <= now ? "That time has already passed. Pick a later one." : null;
}

/** Why this schedule cannot be saved, in words; null when it can. A routine saved switched off only has to be readable: switching it on is another save. */
export function cronProblem(cron: unknown, now: number, enabled = true, zone = "UTC"): string | null {
  if (typeof cron !== "string" || parseCron(cron) === null)
    return 'The schedule needs five fields, like "0 9 * * 1-5" (minute, hour, day of the month, month, day of the week).';
  if (!enabled) return null;
  if (tidyCron(cron).length > MAX_CRON) return "That schedule is too long to show in full. Use a shorter one.";
  if (nextRun(cron, now, zone) === null) return "That schedule never comes round, so the routine would never run.";
  return null;
}

/** The clock a routine runs on, as people say it: "Eastern Time", and "UTC" as it is, never spelled out. */
export const clockName = (zone: string, at?: number): string => (zone === "UTC" ? zone : zoneName(zone, at));
