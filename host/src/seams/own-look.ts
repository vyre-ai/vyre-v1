// Before an agent changes a thing, the tool layer looks up the version it has (agent/src/tools/versions.ts). The agent never gets that answer, so the look alone is not something it read.
// The change it makes next often hands the thing back whole, and then the look counts as reading it. Only where nothing but the agent's own words can come back does it count as a name.
type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Obj) : {});

/** The change a look is made for. */
export interface OwnLook {
  cap: string;
  input: unknown;
}

/** Will the change show the agent no more of the thing than its name? `now`: what the look gave. */
export function onlyItsName(look: OwnLook, now: unknown): boolean {
  const sends = obj(look.input);
  // a saved file answers with its name and version
  if (look.cap === "files.write" || look.cap === "files.save") return true;
  // an automation answers with its steps and its description: both must be the agent's own, or not there
  if (look.cap !== "automations.update" || typeof sends["definition"] !== "object" || sends["definition"] === null) return false;
  const automation = obj(obj(now)["automation"]);
  return typeof automation["id"] === "string" && (typeof sends["description"] === "string" || !automation["description"]);
}

/** Fields of a goal change that bring only the agent's own words. Any other field, a new one too, can let somebody in to what the goal says already: then the look counts. */
const ONLY_WORDS: ReadonlySet<string> = new Set(["goalId", "expectedUpdatedAt", "idempotencyKey", "title", "outcome", "deadline"]);

const brought = new WeakMap<OwnLook, readonly string[]>();
/** Before a look at a goal is noted: what will be noted only because of it, when the agent had not read that before (`had`, as type:id). */
export function lookBrings(look: OwnLook, about: { type: string; id: string | null }, had: readonly string[]): void {
  const at = `${about.type}:${about.id ?? ""}`;
  if (look.cap.startsWith("goals.") && !had.includes(at)) brought.set(look, [at]);
}
/** What only the look for this very change brought. The agent had written its words before that look, so they can not come from it. The look itself is handed over, never a copy, and it counts for all that comes after. */
export function onlyFromLook(look: OwnLook | undefined, cap: string, input: unknown): readonly string[] {
  const goal = obj(input)["goalId"];
  if (!Object.keys(obj(input)).every((k) => ONLY_WORDS.has(k))) return [];
  return look !== undefined && look.cap === cap && typeof goal === "string" && obj(look.input)["goalId"] === goal ? (brought.get(look) ?? []) : [];
}

/** What an agent saw of a goal may go back into that same goal: whoever opens it has those words. `opened`: what is noted only because that goal was opened (answer-kept.ts, onlyOpened).
 * Not into its title: that shows in lists, tasks and search too, also in a later chat that knows nothing of this one. */
export function backIntoGoal(cap: string, input: unknown, opened: ((goalId: string) => readonly string[]) | undefined): readonly string[] {
  const goal = obj(input)["goalId"];
  return cap === "goals.update" && typeof goal === "string" && Object.keys(obj(input)).every((k) => k !== "title" && ONLY_WORDS.has(k)) ? (opened?.(goal) ?? []) : [];
}
