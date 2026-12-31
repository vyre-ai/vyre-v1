// Some changes to a goal answer with a part of it and not with the whole goal: its number, its checks, what a step gave. That part is read just like the goal (invoke.ts, noteChangedGoal).
type Obj = Record<string, unknown>;

/** When such an answer shows something of the goal the caller did not write itself. An action that is not here always does. */
const SHOWS: Readonly<Record<string, (answer: Obj) => boolean>> = {
  "goals.ask": (a) => a["answer"] !== undefined,
  "goals.report": (a) => a["value"] !== undefined,
  "goals.step": (a) => a["result"] !== undefined,
  // these say only that it was done, or give back the caller's own line
  "goals.plan": () => false,
  "goals.complete": () => false,
  "goals.board.add": () => false,
};

export function showsGoal(cap: string, answer: unknown): boolean {
  if (typeof answer !== "object" || answer === null) return false;
  return Object.hasOwn(SHOWS, cap) ? SHOWS[cap]!(answer as Obj) : true;
}
