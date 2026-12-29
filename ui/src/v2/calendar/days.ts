// Days, weeks and where an event stands in a day. Pure; a day is a calendar day where the person is, so a day with a changed clock still starts at midnight.
import { clockIn, deviceZone } from "../../../../lib/zones.ts";
import type { Event1 } from "./queries.ts";

const WD = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
const MON = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"] as const;

export const dayStart = (at: number): number => new Date(at).setHours(0, 0, 0, 0);
export const addDays = (day: number, n: number): number => {
  const d = new Date(day);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n).getTime();
};
/** The seven days of the week an instant is in, Monday first. */
export const weekDays = (at: number): number[] => {
  const first = addDays(dayStart(at), -((new Date(at).getDay() + 6) % 7));
  return [0, 1, 2, 3, 4, 5, 6].map((n) => addDays(first, n));
};
export const toUtcDay = (at: number): number => {
  const d = new Date(at);
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
};
export const fromUtcDay = (at: number): number => {
  const d = new Date(at);
  return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()).getTime();
};

export const shortDay = (day: number): string => WD[new Date(day).getDay()]!.slice(0, 3);
export const dateOf = (day: number): number => new Date(day).getDate();
/** "December 2026", or both months of a week that has two. */
export const monthOf = (days: readonly number[], short = false): string => {
  const a = new Date(days[0]!), b = new Date(days.at(-1)!);
  const [m, n] = [MON[a.getMonth()]!, MON[b.getMonth()]!];
  if (m === n) return `${m} ${a.getFullYear()}`;
  // two months do not fit on one line of a phone
  if (short) return monthOf(days).replace(m, m.slice(0, 3)).replace(n, n.slice(0, 3));
  return a.getFullYear() === b.getFullYear() ? `${m} to ${n} ${b.getFullYear()}` : `${m} ${a.getFullYear()} to ${n} ${b.getFullYear()}`;
};
/** "Today", "Tomorrow", "Tuesday 29 December". */
export const dayWords = (day: number, now: number): string => {
  const today = dayStart(now);
  if (day === today) return "Today";
  if (day === addDays(today, 1)) return "Tomorrow";
  const d = new Date(day);
  return `${WD[d.getDay()]} ${d.getDate()} ${MON[d.getMonth()]}`;
};
export const clock = (at: number): string => clockIn(at, deviceZone());
/** When an event is, said in full. */
export const whenWords = (e: Pick<Event1, "startsAt" | "endsAt" | "allDay">, now: number): string => {
  const a = dayStart(e.startsAt);
  const b = dayStart(Math.max(e.startsAt, e.endsAt - 1));
  if (e.allDay) return a === b ? `${dayWords(a, now)}, all day` : `${dayWords(a, now)} to ${dayWords(b, now)}`;
  return a === b ? `${dayWords(a, now)}, ${clock(e.startsAt)} to ${clock(e.endsAt)}` : `${dayWords(a, now)} ${clock(e.startsAt)} to ${dayWords(b, now)} ${clock(e.endsAt)}`;
};

/** For the fields: "2026-12-29" and "09:30", and back. NaN when a field is empty. */
const two = (n: number): string => String(n).padStart(2, "0");
export const dateField = (at: number): string => {
  const d = new Date(at);
  return `${String(d.getFullYear()).padStart(4, "0")}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
};
export const timeField = (at: number): string => `${two(new Date(at).getHours())}:${two(new Date(at).getMinutes())}`;
export const fieldsAt = (date: string, time: string): number => {
  const [y, m, d] = date.split("-").map(Number), [h, min] = time.split(":").map(Number);
  return new Date(y ?? NaN, (m ?? NaN) - 1, d, h, min).getTime();
};

export const onDay = (e: Event1, day: number): boolean => e.startsAt < addDays(day, 1) && (e.endsAt > day || e.startsAt >= day);
/** Whole days, and what runs over a whole day, stand above the hours. */
export const isLong = (e: Event1): boolean => e.allDay || e.endsAt - e.startsAt >= 86_400_000;

/** Minutes after midnight on this day's clock, kept inside the day. */
const minuteOn = (at: number, day: number): number => (at <= day ? 0 : at >= addDays(day, 1) ? 1440 : new Date(at).getHours() * 60 + new Date(at).getMinutes());

export interface Block { e: Event1; top: number; len: number; lane: number; lanes: number }
export interface Rest { top: number; n: number; lanes: number }
/** Never drawn shorter, so a name can be read and pressed. */
const SHORTEST = 28;
/** Side by side in one day at most. What does not fit is counted, and the day opened as a list shows it. */
export const LANES = 3;

/** Events of one day side by side where they overlap. */
export function lay(events: readonly Event1[], day: number): { blocks: Block[]; rest: Rest[] } {
  const blocks: Block[] = [];
  const rest: Rest[] = [];
  let group: Block[] = [];
  let ends: number[] = [];
  const close = (): void => {
    const lanes = Math.min(ends.length, LANES);
    const cut = ends.length > LANES;
    // the last lane is the count's when there are too many
    const shown = cut ? LANES - 1 : LANES;
    const out = group.filter((b) => b.lane >= shown);
    for (const b of group) if (b.lane < shown) blocks.push({ ...b, lanes });
    if (cut) rest.push({ top: Math.min(...out.map((b) => b.top)), n: out.length, lanes });
    group = [];
    ends = [];
  };
  const mine = events.filter((e) => !isLong(e) && onDay(e, day)).sort((a, b) => a.startsAt - b.startsAt || b.endsAt - a.endsAt || a.id.localeCompare(b.id));
  for (const e of mine) {
    const start = minuteOn(e.startsAt, day);
    const len = Math.max(SHORTEST, minuteOn(e.endsAt, day) - start);
    const top = Math.min(start, 1440 - len);
    if (ends.length > 0 && ends.every((x) => x <= top)) close();
    const free = ends.findIndex((x) => x <= top);
    const lane = free < 0 ? ends.length : free;
    ends[lane] = top + len;
    group.push({ e, top, len, lane, lanes: 1 });
  }
  if (group.length > 0) close();
  return { blocks, rest };
}
