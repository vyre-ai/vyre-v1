// What a held change of somebody's own goal or automation says after "wants to": the thing by the name its owner knows, and what would change. Nothing here decides anything.
import { visibleText } from "./visible-text.ts";
import { validZone } from "./zones.ts";

type Obj = Record<string, unknown>;

/** A name on the card's one line: short enough that what would happen is never cut off behind it. */
export const ownName = (s: string): string => {
  const seen = visibleText(s.trim(), 200);
  return seen.length > 40 ? `${seen.slice(0, 39).trimEnd()}…` : seen;
};

/** The held acts that name a goal or an automation, and the words around that name. */
const OWN: Readonly<Record<string, (name: string) => string>> = {
  "goals.confirm": (n) => `start the goal “${n}”`,
  "goals.resume": (n) => `start the paused goal “${n}” again`,
  "goals.pause": (n) => `pause the goal “${n}”`,
  "goals.stop": (n) => `stop the goal “${n}” for good`,
  "goals.plan": (n) => `add work to the goal “${n}”`,
  "goals.report": (n) => `report on the goal “${n}”`,
  "goals.extend": (n) => `move the deadline of the goal “${n}”`,
  "goals.update": (n) => `change the goal “${n}”`,
  "automations.promote": (n) => `share the automation “${n}” with the Space`,
  "automations.webhook_url.rotate": (n) => `change the webhook address of “${n}”, the old one stops working`,
};
export const namesItsOwn = (cap: string): boolean => Object.hasOwn(OWN, cap);

/** The parts of a goal an update can carry, as people know them. */
const PARTS: Readonly<Record<string, string>> = {
  title: "name",
  outcome: "outcome",
  finish: "finish line",
  deadline: "deadline",
  budget: "budget",
  rhythm: "check-in times",
  quiet: "quiet hours",
  zone: "time zone",
  helpers: "helpers",
  projectId: "project",
  recordIds: "linked records",
  permissions: "permissions",
  stuckAfter: "time before it counts as stuck",
  leadAgentId: "lead agent",
  owner: "owner",
  plan: "plan",
};
const list = (xs: string[]): string => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
const day = (at: unknown, zone: string | undefined): string => {
  const d = new Date(typeof at === "number" ? at : Number.NaN);
  if (Number.isNaN(d.getTime())) return "";
  return ` to ${new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: zone && validZone(zone) ? zone : "UTC" }).format(d)}`;
};

/** Null: the plain words stand. `name` is the title as its owner sees it, read by the Gate and never taken from the call. */
export function ownShort(cap: string, input: Obj, name: string | undefined, zone?: string): string | null {
  if (!name || !namesItsOwn(cap)) return null;
  const words = OWN[cap]!(name);
  if (cap === "goals.extend") return `${words}${day(input["deadline"], zone)}`;
  if (cap !== "goals.update") return words;
  const parts = Object.keys(PARTS).filter((k) => input[k] !== undefined);
  if (parts.length === 1 && typeof input["title"] === "string") return `rename the goal “${name}” to “${ownName(input["title"])}”`;
  if (parts.length === 1 && parts[0] === "deadline") return `${OWN["goals.extend"]!(name)}${day(input["deadline"], zone)}`;
  return parts.length > 0 ? `change the ${list(parts.map((k) => PARTS[k]!))} of the goal “${name}”` : words;
}
