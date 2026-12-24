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
