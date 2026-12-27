// A step of an automation writes as a person or as the company, so the check on an agent's own words does not see it. What an agent had a hand in is held to the same rule: where the words land, everybody who can open that place
// may open what the Run read. Actions that check this themselves (words-answered.ts, ANSWERED) get what was read with the call.
import type { WordsLand } from "../../../lib/closed-words.ts";
import type { StepRead } from "../../../packages/contracts/src/ctx.ts";
import type { CapabilityDef } from "../../../packages/contracts/src/types.ts";
import type { ResourceRef } from "../../../kernel/src/authorize/index.ts";
import type { CtxSeed, InvokeDeps } from "../invoke.ts";
import { carried } from "./carried-words.ts";
import { handsOn } from "./handed-on.ts";
import { CHECKED } from "./words-answered.ts";
import { wordsLand } from "./words-land.ts";

export const STEP_SHUT = "This automation read something that not everyone who could read this may open, so this step did not save it. Give them access to what it read, or save it in a place only the right people can open.";

type Read = StepRead["reads"][number] & { fieldsOnly?: boolean };

/** Words that go back into the one thing they came from are read by the same people as before. In a record not all of them see every field, so there its fields are still asked about. */
export function pastItself(reads: readonly Read[], land: WordsLand | null): readonly Read[] {
  if (land === null || land.partial === true || land.people.length > 0 || land.places.length !== 1) return reads;
  const [at] = land.places;
  return reads.flatMap((r) => (r.type !== at!.type || r.id !== at!.id ? [r] : r.fields ? [{ ...r, fieldsOnly: true }] : []));
}

/** May this call of a step not be made? Only the call the step makes itself is asked about. */
export async function stepWordsShut(deps: InvokeDeps, c: CapabilityDef, input: unknown, seed: CtxSeed, resource: ResourceRef | null): Promise<boolean> {
  const read = seed.step?.read ?? [];
  if (!deps.stepReadsShut || read.length === 0 || seed.callerModule !== "steps-core" || !CHECKED.has(c.name)) return false;
  if (!carried(c.input, input, deps.shapes, c.name).words && handsOn(c.name, input, false) === undefined) return false;
  for (const { person, reads } of read) {
    const on = deps.landsOn ? await deps.landsOn(c.name, input, seed, person) : [input];
    const land = on === null ? null : wordsLand(on, resource, (id) => deps.typeOf?.(id), deps.meant);
    const left = pastItself(reads, land);
    if (left.length > 0 && (await deps.stepReadsShut(seed, { person, reads: left, land }))) return true;
  }
  return false;
}
