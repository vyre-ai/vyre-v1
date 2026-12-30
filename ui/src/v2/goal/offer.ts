// Whether a project may be offered a new goal: every goal it has is one the reader may open, and each of them is over.

/** The statuses of a goal that is over. */
export const OVER: ReadonlySet<string> = new Set(["done", "missed", "stopped"]);

/** `count` is how many goals the project has (told only to who may change it), `seen` the ones the reader may open. A goal they may not open could be running, so then nothing is offered. */
export const offersGoal = (count: number | null | undefined, seen: readonly { status: string }[] | null | undefined): boolean =>
  typeof count === "number" && Array.isArray(seen) && seen.length === count && seen.every((g) => OVER.has(g.status));
