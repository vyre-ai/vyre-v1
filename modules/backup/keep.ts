// Which automatic backups stay (Ivan, 30 Dec 2026): the last 3, one a day for 7 days, one a week for 4 weeks. Pure, so the rule is tested alone; the handler does the removing.
const DAY = 86_400_000;
export const KEEP_LAST = 3;
export const KEEP_DAYS = 7;
export const KEEP_WEEKS = 4;

/** The ids to keep out of `items` (good backups only, any order) at the time `now`. Days and weeks are those of the calendar (UTC, weeks from Monday), never counted back from now:
 *  this runs after every backup, and a week counted from now would move under its backup and remove it before it got old enough to stand for an earlier week.
 *  The week we are in and the KEEP_WEEKS before it each keep their newest, so the oldest kept is three to four weeks back. */
export function keptByAge(items: readonly { backupId: string; at: number }[], now: number): Set<string> {
  const dayOf = (t: number): number => Math.floor(t / DAY);
  const weekOf = (t: number): number => Math.floor((dayOf(t) + 3) / 7); // day 0 was a Thursday
  const newestFirst = [...items].sort((a, b) => b.at - a.at);
  const keep = new Set(newestFirst.slice(0, KEEP_LAST).map((i) => i.backupId));
  const days = new Set<number>();
  const weeks = new Set<number>();
  for (const i of newestFirst) {
    const day = dayOf(i.at);
    const week = weekOf(i.at);
    if (dayOf(now) - day < KEEP_DAYS && !days.has(day)) keep.add(i.backupId);
    if (weekOf(now) - week <= KEEP_WEEKS && !weeks.has(week)) keep.add(i.backupId);
    days.add(day);
    weeks.add(week);
  }
  return keep;
}
