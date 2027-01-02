// What the gate says of a thing that a call named and that is not there: which kind of thing, and the name as the caller gave it (never an id).
// Work in a chat that keeps the caller out must answer with exactly this too, else the difference says that the work is real (invoke.ts asks for it when a run's own tool says "not found").
import type { CapabilityDef } from "../../../packages/contracts/src/types.ts";
import { notFoundLine, sayableName } from "../../../lib/words/errors.ts";
import { missingThing } from "../routes/resource.ts";

/** Said to an agent refused on a record type: one that is closed to it and one that was never made read the same. */
export const NO_SUCH_TYPE = "There is no record type with that name here, or you have not been given it. Call schema_describe to see the record types and use one of their ids.";

/** An id no run has: what is said of closed work is decided on it. */
export const NO_RUN = "run_00000000000000";

export function notThere(
  cap: Pick<CapabilityDef, "resource">,
  input: unknown,
  resource: { type: string },
): { message: string; details: { thing: string; name?: string } } {
  const missing = missingThing(cap, input, resource);
  const name = sayableName(missing.name);
  return {
    message: notFoundLine(missing.kind, missing.name),
    details: { thing: missing.kind, ...(name !== null ? { name } : {}) },
  };
}
