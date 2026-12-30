// What a person must be able to do with an agent to save a routine on it. Stopping your own routine needs nothing more than seeing the agent; running it again as it was needs using it; anything else changes the agent's work.
import { tidyCron } from "./routine-cron.ts";
import { watchRef, type Watch } from "./watch-ref.ts";

/** A routine as agents.routines.list gives it, and as agents.routine.save takes it. */
export interface RoutineBody {
  title?: unknown;
  cron?: unknown;
  /** a one-time alarm's instant */
  at?: unknown;
  /** a save that names no zone keeps the one it has */
  tz?: unknown;
  prompt?: unknown;
  channelId?: unknown;
  enabled?: unknown;
  kind?: unknown;
  watch?: unknown;
}
export type RoutineRight = "view" | "use" | "edit";

const bodyOf = (r: RoutineBody, kept?: RoutineBody): string => {
  const watch = r.kind === "watch";
  return JSON.stringify([
    typeof r.title === "string" ? r.title.trim() : null,
    r.prompt ?? null,
    r.channelId ?? null,
    watch ? watchRef(r.watch as Watch | null | undefined) : null,
    watch ? null : typeof r.cron === "string" ? tidyCron(r.cron) : null,
    watch ? null : (r.tz ?? kept?.tz ?? "UTC"),
    watch ? null : (r.at ?? null),
    watch,
  ]);
};

/** The same words, clock and places; whether it is switched on is not part of it. */
export const sameBody = (a: RoutineBody, b: RoutineBody): boolean => bodyOf(a, b) === bodyOf(b);

/** `saved`: the asker's own routine that is being saved again, or nothing when there is none. */
export function rightToSave(input: RoutineBody, saved: RoutineBody | null | undefined): RoutineRight {
  if (!saved || !sameBody(input, saved)) return "edit";
  return input.enabled === false ? "view" : "use";
}
/** Handing a routine back is letting go of it; handing it on gives the agent's work to somebody else. */
export const rightToHand = (input: { undo?: unknown }): RoutineRight => (input.undo === true ? "view" : "edit");

export const MAY_NOT_SET = "You may not change this agent, so you cannot set or change its routines. You can switch off, delete or hand back a routine that is yours.";
export const MAY_NOT_RUN = "You may not use this agent, so its routine cannot be switched on.";
export const refusalFor = (right: RoutineRight): string => (right === "edit" ? MAY_NOT_SET : MAY_NOT_RUN);
