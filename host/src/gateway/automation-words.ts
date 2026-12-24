// Words an agent puts into an automation after it read something closed. Who may open the automation is looked at when it is saved (modules/automations/shown-to.ts), but its steps run later, somewhere else.
// So the door lets it through without a question only when each step that writes words is looked at again when it runs. What the agent had read is kept with the step and goes along with it.
import { registry } from "../../../generated/registry.ts";
import type { Defs } from "../../../packages/contracts/src/jsonschema.ts";
import type { JsonSchema } from "../../../packages/contracts/src/types.ts";
import { carried } from "./carried-words.ts";
import { ANSWERED } from "./words-answered.ts";

interface StepDef {
  key: string;
  cap?: string;
  effects: string;
  gateAct?: string;
  input?: JsonSchema;
}
const STEPS = new Map((registry.steps as readonly StepDef[]).map((s) => [s.key, s] as const));
const SAVES = new Set(["automations.create", "automations.draft.save", "automations.update"]);

/** What the door knows of a saved automation: its steps, and whether only this person may open it and its runs. */
export interface SavedAutomation {
  nodes: unknown;
  onlyFor(person: string | undefined): boolean;
}

/** Is this step held to its words when it runs? By the action itself (words-answered.ts), or by the Gate, which holds what goes out of the company until a person said yes to it. */
function heldLater(def: StepDef, input: Record<string, unknown>): boolean {
  if (def.effects === "read") return true;
  if (def.cap !== undefined && ANSWERED.has(def.cap)) return true;
  // a mail kept as a draft goes nowhere, so the Gate does not look at it, and everyone with the mailbox reads it
  return def.effects === "outward" && def.gateAct !== undefined && def.gateAct !== "none" && def.gateAct !== "post" && input["draftOnly"] === undefined;
}

/** A record's own fields hold what is written down, so only an id, an address or a link in them says where it goes. */
const NAMES_A_PLACE = /^[a-z]+_[A-Za-z0-9_]+$|@|:\/\//;
function plainFields(key: string, input: Record<string, unknown>): Record<string, unknown> {
  const fields = input["fields"];
  if (!key.startsWith("records.") || typeof fields !== "object" || fields === null) return input;
  return { ...input, fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, typeof v === "string" && !NAMES_A_PLACE.test(v) ? "" : v])) };
}

/** The steps with words that nobody looks at again when they run, each with all it says except the writing itself; also those inside a loop or a branch. Null: a step nobody here knows, or two with one name. */
function openSteps(value: unknown, defs: Defs | undefined, deep = 0): Map<string, string> | null {
  const open = new Map<string, string>();
  if (deep > 30) return null;
  if (typeof value !== "object" || value === null) return open;
  const node = value as Record<string, unknown>;
  if (typeof node["key"] === "string" && typeof node["id"] === "string") {
    const def = STEPS.get(node["key"]);
    if (def === undefined) return null;
    const input = (node["input"] ?? {}) as Record<string, unknown>;
    const said = carried(def.input, input, defs);
    if ((node["ai"] !== undefined || said.words) && !heldLater(def, input)) open.set(node["id"], `${def.key}\n${JSON.stringify(node["ai"] ?? null)}\n${carried(def.input, plainFields(def.key, input), defs).where}`);
  }
  for (const v of Object.values(node)) {
    const inside = openSteps(v, defs, deep + 1);
    if (inside === null) return null;
    for (const [id, step] of inside) {
      // two steps with one name: which of them was there before can not be told
      if (open.has(id)) return null;
      open.set(id, step);
    }
  }
  return open;
}
const allHeld = (nodes: unknown, defs: Defs | undefined): boolean => openSteps(nodes, defs)?.size === 0;

/** The same steps, whatever the order their fields are written in. */
const same = (a: unknown, b: unknown): boolean => {
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return a === b;
  const [x, y] = [a as Record<string, unknown>, b as Record<string, unknown>];
  const keys = [...new Set([...Object.keys(x), ...Object.keys(y)])];
  return keys.every((k) => same(x[k], y[k]));
};

/** What an agent read in the thing it now changes may go back into it: whoever opens it has those words. A file; and an automation, when each step nobody looks at again was there before and writes to the same place. */
export function backInto(action: string, input: unknown, defs: Defs | undefined, saved: ((id: string) => SavedAutomation | undefined) | undefined): string[] {
  const call = (input ?? {}) as { fileId?: unknown; automationId?: unknown; definition?: { nodes?: unknown } };
  if (action === "files.write" && typeof call.fileId === "string") return [`file:${call.fileId}`];
  if (action !== "automations.update" || typeof call.automationId !== "string") return [];
  const [was, now] = [openSteps(saved?.(call.automationId)?.nodes, defs), openSteps(call.definition?.nodes, defs)];
  return was && now && [...now].every(([id, step]) => was.get(id) === step) ? [`automation:${call.automationId}`] : [];
}

/** May the agent save or start this automation without a question about closed words? */
export function automationAnswers(action: string, input: unknown, person: string | undefined, defs: Defs | undefined, saved: ((id: string) => SavedAutomation | undefined) | undefined): boolean {
  const call = (input ?? {}) as { automationId?: unknown; copyOf?: unknown; definition?: { nodes?: unknown } };
  if (SAVES.has(action)) {
    // the steps as they were: the agent put no words in them
    const was = action === "automations.update" && typeof call.automationId === "string" ? saved?.(call.automationId) : undefined;
    if (was !== undefined && same(was.nodes, call.definition?.nodes)) return true;
    const from = typeof call.copyOf === "string" ? saved?.(call.copyOf) : { nodes: [] };
    return from !== undefined && allHeld(from.nodes, defs) && allHeld(call.definition?.nodes, defs);
  }
  if (action !== "automations.run" || typeof call.automationId !== "string") return false;
  // what it is started with stays with the run, so everyone who may open the run reads it
  const it = saved?.(call.automationId);
  return it !== undefined && it.onlyFor(person) && allHeld(it.nodes, defs);
}
