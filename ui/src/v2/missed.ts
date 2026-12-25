// A goal that missed its date waits for one of two answers: a new date, or close. Home on a computer and on a phone use these words and this one rule for the day.
import { deviceZone, instantOf, localInput } from "../../../lib/zones.ts";
import type { PauseState } from "./pause.ts";
import type { SurfaceData } from "./surface.ts";

export const MISSED = "Missed its date";
export const CLOSE_SAYS = "Its open tasks go away too. This can't be undone.";
const WEEK = 7 * 86_400_000;

/** Which of the two answers is being given, and the day picked so far ("2026-12-31"). */
export interface MissedStep {
  id: string;
  step: "date" | "close";
  day: string;
}

/** The day of an instant on the person's own calendar, as a date field writes it. */
export const dayOf = (at: number): string => localInput(at, deviceZone()).slice(0, 10);
/** A week ahead: the day the field starts on. */
export const weekOn = (now: number): string => dayOf(now + WEEK);
/** A picked day lasts until its end. Null: no day was picked. */
export const endOf = (day: string): number | null => instantOf(`${day}T23:59`, deviceZone());

/** The missed goals this person may answer for. One that cannot be read is not offered. */
export async function readMissed(data: SurfaceData, query: string, ids: string[]): Promise<string[]> {
  const got = await Promise.all(ids.map((id) => data.get(query, { project: id }).catch(() => null)));
  return ids.filter((_id, i) => {
    const p = got[i] as PauseState | null;
    return p?.may === true && p.missed === true;
  });
}
