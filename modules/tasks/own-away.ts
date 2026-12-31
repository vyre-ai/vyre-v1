// A request that waits for a group or a role is put away by each person for themselves (ticket 712).
// Kept as one reserved working note per person: away.<personId> = the time it comes back.
import type { Assignee } from "./projections.ts";

export const AWAY = "away.";
export const awayKey = (personId: string): string => `${AWAY}${personId}`;

/** True when whoever must act next is a group or a role, so several people see it. */
export const isShared = (holder: Assignee | undefined): boolean => holder?.kind === "group" || holder?.kind === "role";

type Put = { workingNotes: Record<string, string>; snoozedUntil?: number | undefined };

/** Until when this task is put away for this person: for everyone, or by themselves. */
export function awayUntil(t: Put, personId: string): number | undefined {
  return latest([t.snoozedUntil, Number(t.workingNotes[awayKey(personId)])]);
}

/** Until when anybody at all has it put away: what the Gate asks before it lets a held act run out. */
export function anyAway(t: Put): number | undefined {
  return latest([t.snoozedUntil, ...Object.entries(t.workingNotes).map(([k, v]) => (k.startsWith(AWAY) ? Number(v) : undefined))]);
}

/** Who put it away and until when: what a reminder asks before it reaches that person. */
export function awayByPerson(notes: Record<string, string>): Record<string, number> {
  return Object.fromEntries(Object.entries(notes).filter(([k]) => k.startsWith(AWAY)).map(([k, v]) => [k.slice(AWAY.length), Number(v)]));
}

export function withoutAway(notes: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(notes).filter(([k]) => !k.startsWith(AWAY)));
}

function latest(times: (number | undefined)[]): number | undefined {
  const real = times.filter((n): n is number => n !== undefined && Number.isFinite(n));
  return real.length ? Math.max(...real) : undefined;
}
