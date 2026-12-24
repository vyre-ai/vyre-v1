// How long work waits that an account limit stopped (thread j5p93vap).
const MIN = 60_000;
const SHORTEST = 15 * MIN;
const LONGEST_GUESS = 60 * MIN;
/** A provider that names a time further away than the longest limit there is (a month) is not believed. */
const LONGEST = 32 * 24 * 60 * MIN;

/** The time to try again: when the provider says the account is free, else a guess that grows with how long the work waits already. */
export function holdUntil(at: number, waitsSince: number, resetsAt?: number): number {
  if (resetsAt !== undefined && Number.isFinite(resetsAt))
    return resetsAt > at ? Math.min(resetsAt, at + LONGEST) : at + SHORTEST;
  return at + Math.min(LONGEST_GUESS, Math.max(SHORTEST, at - waitsSince));
}

/** The time to look again at a budget that running steps hold: 15 seconds after the first refusal, then as long as the work waits already, at most a minute. */
export const busyHoldUntil = (at: number, waitsSince: number): number => at + Math.min(MIN, Math.max(MIN / 4, at - waitsSince));

/** Told once: a wait until the time the chat was told already, or only a little longer, is no news. */
export const isNews = (told: number | undefined, at: number, until: number): boolean =>
  told === undefined || (until - at > LONGEST_GUESS && until - told > LONGEST_GUESS);

const LOOK_LONGEST = 24 * 60 * MIN;
/** The time to look again at a goal's budget nobody raised yet: a minute after the first refusal, then as long as the work waits already, at most a day. A raise makes it look at once. */
export const budgetHoldUntil = (at: number, waitsSince: number, first: boolean): number =>
  at + (first ? MIN : Math.min(LOOK_LONGEST, Math.max(MIN, at - waitsSince)));
