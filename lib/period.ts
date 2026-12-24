// The period on top of the Dashboard and what it is compared with. Days are "YYYY-MM-DD" in the company's time zone.
// The comparison always covers the same number of days as the period (design part 20).

import { dayIn } from "./zones.ts";

export type PeriodKey = "week" | "month" | "last" | "quarter" | "year" | `m:${number}`;
export type Against = "before" | "lastyear";

export interface Span {
  from: string;
  to: string;
}

const DAY = 86_400_000;
export const MONTHS = [
  "January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December",
];

const ms = (d: string): number => Date.parse(`${d}T00:00:00Z`);
const day = (t: number): string => new Date(t).toISOString().slice(0, 10);
export const addDays = (d: string, n: number): string => day(ms(d) + n * DAY);
export const daysIn = (s: Span): number => Math.round((ms(s.to) - ms(s.from)) / DAY) + 1;
const parts = (d: string): [number, number, number] => {
  const t = new Date(ms(d));
  return [t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate()];
};
const first = (y: number, m: number): string => day(Date.UTC(y, m, 1));
const lastOf = (y: number, m: number): string => day(Date.UTC(y, m + 1, 0));

/** The same date some months earlier; the 31st becomes the last day of a shorter month. */
function monthsBack(d: string, n: number): string {
  const [y, m, q] = parts(d);
  const start = new Date(Date.UTC(y, m - n, 1));
  const len = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0)).getUTCDate();
  return day(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), Math.min(q, len)));
}

/** Today where the company is. */
export const todayIn = (zone: string, now: number): string => day(dayIn(now, zone) * DAY);

export function span(key: PeriodKey, today: string): Span {
  const [y, m] = parts(today);
  if (key === "week") return { from: addDays(today, -((new Date(ms(today)).getUTCDay() + 6) % 7)), to: today };
  if (key === "month") return { from: first(y, m), to: today };
  if (key === "quarter") return { from: first(y, m - (m % 3)), to: today };
  if (key === "year") return { from: first(y, 0), to: today };
  // a named month is the last one of that name that has started
  const month = key === "last" ? m - 1 : Number(key.slice(2));
  const year = key !== "last" && month > m ? y - 1 : y;
  const to = lastOf(year, month);
  return { from: first(year, month), to: to < today ? to : today };
}

const BACK: Record<string, number> = { month: 1, quarter: 3, year: 12 };

export function comparedSpan(key: PeriodKey, today: string, against: Against): Span {
  const now = span(key, today);
  const len = daysIn(now);
  const from =
    against === "lastyear" ? monthsBack(now.from, 12) : key === "week" ? addDays(now.from, -7) : monthsBack(now.from, BACK[key] ?? 1);
  let to = addDays(from, len - 1);
  // a shorter month before: keep the same number of days and do not run into the period itself
  if (to >= now.from) to = addDays(now.from, -1);
  return { from: addDays(to, 1 - len), to };
}

export function periodName(key: PeriodKey, today: string): string {
  if (key === "week") return "This week";
  if (key === "month") return "This month";
  if (key === "last") return "Last month";
  if (key === "quarter") return "This quarter";
  if (key === "year") return "This year";
  const [y] = parts(span(key, today).from);
  return `${MONTHS[Number(key.slice(2))]}${y === parts(today)[0] ? "" : ` ${y}`}`;
}

export function againstName(key: PeriodKey, today: string, against: Against): string {
  if (against === "lastyear" && key !== "year") return "the same time last year";
  if (key === "week") return "last week";
  if (key === "quarter") return "last quarter";
  if (key === "year") return "last year";
  const [y, m] = parts(comparedSpan(key, today, "before").to);
  return `${MONTHS[m]}${y === parts(today)[0] ? "" : ` ${y}`}`;
}

/** "1 to 22 December", "28 November to 4 December", with the year only when it is not this one. */
export function spanName(s: Span, today: string): string {
  const [y, m, d] = parts(s.from);
  const [Y, M, D] = parts(s.to);
  const year = (n: number): string => (n === parts(today)[0] ? "" : ` ${n}`);
  if (s.from === s.to) return `${d} ${MONTHS[m]}${year(y)}`;
  if (y === Y && m === M) return `${d} to ${D} ${MONTHS[M]}${year(Y)}`;
  return `${d} ${MONTHS[m]}${y === Y ? "" : ` ${y}`} to ${D} ${MONTHS[M]}${year(Y)}`;
}
