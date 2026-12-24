// The one word under a goal's number, from its own readings: reached and kept, too few days, ahead of the straight line, or whether its latest speed still makes the date.

export type Verdict = "Holding" | "Too early to call" | "On pace" | "Improving" | "Behind";

export interface Aim {
  target: number;
  down: boolean;
  startAt: number;
  start: number;
  deadline: number;
}

const DAY = 86_400_000;
/** Readings that cover fewer calendar days than this say nothing about a direction. */
const DAYS = 3;
/** How many of the last readings the latest speed is taken over. */
const RECENT = 3;

/** The straight line from the start to the target by the deadline, at a moment. The word is judged against it and the card draws it. */
export function lineAt(aim: Aim, t: number): number {
  const span = aim.deadline - aim.startAt;
  if (span <= 0) return aim.target;
  return aim.start + (aim.target - aim.start) * Math.min(1, Math.max(0, (t - aim.startAt) / span));
}

export function verdictOf(aim: Aim, readings: ReadonlyArray<{ at: number; value: number }>, now: number): Verdict {
  const sign = aim.down ? -1 : 1;
  const met = (v: number): boolean => sign * (v - aim.target) >= 0;
  const first = readings[0];
  const last = readings[readings.length - 1];
  const before = readings[readings.length - 2];
  if (last && before && met(last.value) && met(before.value)) return "Holding";
  if (last && met(last.value)) return "Improving";
  if (!first || !last || readings.length < 3 || last.at - first.at < (DAYS - 1) * DAY) return "Too early to call";
  if (sign * (last.value - lineAt(aim, last.at)) >= 0) return "On pace";
  const from = readings[Math.max(0, readings.length - RECENT)] ?? first;
  const speed = (sign * (last.value - from.value)) / Math.max(1, last.at - from.at);
  return speed * Math.max(0, aim.deadline - now) >= sign * (aim.target - last.value) ? "Improving" : "Behind";
}
