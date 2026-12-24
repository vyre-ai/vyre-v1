// The brake on repeated wake-ups: when Vyre wakes an agent again for the same thing and no message has come in, each wait is longer, and after a few rounds it stops until something
// new arrives. A message, and a wake for something not asked about before (a new event, a planned time, an answer), are never slowed. Only rows of the queue are read, so it holds after
// a restart.
import type { QueueItem } from "./types.ts";

/** How many wakes for one thing start at once, then the pauses before the next ones. After the last pause the next one does not run. */
export const FREE_WAKES = 3;
export const PAUSES_MS: readonly number[] = [60_000, 300_000, 900_000];
/** A quiet hour ends a row of repeats that had not been stopped yet: tries far apart are not a loop. */
export const QUIET_MS = 3_600_000;
/** A round in which helpers brought something back is work: it is never slowed, and only a row this long is taken for helpers sent out for ever. */
export const HELPED = "helpers:results";
export const HELPED_WAKES = 25;

/** `first`: this is the wake that is stopped before all the others like it, so a person is told now and not again. `times`: how often it ran before. */
export type Brake = { run: "now" } | { run: "after"; ms: number } | { run: "stop"; first: boolean; times: number };

export type BrakeRow = Pick<QueueItem, "kind" | "agentId" | "about" | "enqueuedAt" | "heldUntil" | "stopReason">;

/** How many wakes for `about` run before it is stopped. */
export const stoppedAfter = (about: string): number => (about === HELPED ? HELPED_WAKES : FREE_WAKES + PAUSES_MS.length);

/** What happens to one more wake of `agentId` about `about`, given the chat's earlier rows, oldest first. */
export function brake(rows: readonly BrakeRow[], agentId: string, about: string, now: number): Brake {
  const free = about === HELPED ? HELPED_WAKES : FREE_WAKES;
  const pauses = about === HELPED ? [] : PAUSES_MS;
  const stopped = free + pauses.length;
  let before = 0;
  let later = now;
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i]!;
    if (row.agentId !== agentId) continue;
    if (row.kind !== "wake") break;
    // something came back since, so the empty rounds before it are not one row with these
    if (about === "helpers" && row.about === HELPED) break;
    if (row.about !== about) continue;
    // it never got to work (engine.ts marks it): nothing was spent, so it is not a repeat
    if (row.stopReason === "waited") continue;
    // a person pressed Carry on here: the count starts over
    if (row.stopReason === "carried") break;
    if (before < stopped && later - (row.heldUntil ?? row.enqueuedAt) > QUIET_MS) break;
    later = row.enqueuedAt;
    before++;
  }
  if (before < free) return { run: "now" };
  const ms = pauses[before - free];
  return ms === undefined ? { run: "stop", first: before === stopped, times: stopped } : { run: "after", ms };
}
