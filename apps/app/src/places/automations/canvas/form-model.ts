// What the Configure tab asks for. Pure functions, no React: a control for every property of a step's input schema, a form for every trigger, and a one-line summary of each that says
// "Not set up" when something the Automation cannot run without is missing. The tests walk the whole catalog (generated/registry.json) through these, so a step or trigger that has no form fails there.
import { isRawId } from "../../../../../../lib/id-shapes.ts";
import { fieldsOf } from "./form-table.ts";

import { present, cronSummary } from "../../../../../../lib/trigger-fields.ts";
// Triggers moved to lib, where the new screens read them too.
export { NOT_SET_UP, present, cronSummary, optionWords, TRIGGER_SPECS, specOf, fieldsOfTrigger, fieldsFor, triggerValue, triggerText, writeTriggerField, triggerMissing, triggerSummary } from "../../../../../../lib/trigger-fields.ts";
export type { TriggerFieldKind, Pick, TriggerField, TriggerSpec, TriggerLike, RefNames } from "../../../../../../lib/trigger-fields.ts";

const isRec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** A field's name as a person reads it. No label is a raw key: "numberId" is Number, "fileIds" is Files, a lone "id" is Reference. */
export const humanize = (k: string): string =>
  (/^id$/i.test(k) ? "reference" : /^ids$/i.test(k) ? "references" : k.replace(/Ids$/, "s").replace(/Id$/, ""))
    .replace(/([A-Z])/g, " $1")
    .replace(/[_.]+/g, " ")
    .replace(/^./, (x) => x.toUpperCase())
    .trim();

// ---------------------------------------------------------------- schemas

/** Follow `$ref` into `defs` (the registry's $defs). A reference with no definition stays as it is and the control for it is a JSON box. Depth is capped, so a cycle ends. */
export function resolveSchema(schema: unknown, defs: Record<string, unknown> | undefined, depth = 0): unknown {
  if (depth > 6 || !isRec(schema)) return schema;
  const ref = schema["$ref"];
  if (typeof ref === "string") {
    const hit = defs?.[ref.replace(/^#\/\$defs\//, "")];
    return hit === undefined ? schema : resolveSchema(hit, defs, depth + 1);
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(schema)) {
    if (k === "properties" && isRec(v)) {
      const props: Record<string, unknown> = {};
      for (const [name, p] of Object.entries(v)) props[name] = resolveSchema(p, defs, depth + 1);
      out[k] = props;
    } else if (k === "items") out[k] = resolveSchema(v, defs, depth + 1);
    else out[k] = v;
  }
  return out;
}

export function requiredOf(schema: unknown): string[] {
  return isRec(schema) && Array.isArray(schema["required"])
    ? schema["required"].filter((x): x is string => typeof x === "string")
    : [];
}

// ---------------------------------------------------------------- step controls

export type ControlKind = "text" | "multiline" | "number" | "toggle" | "choice" | "list" | "json" | "who";
export interface Control {
  name: string;
  label: string;
  kind: ControlKind;
  required: boolean;
  options: string[];
  placeholder: string;
  hint: string;
  /** A sign-in or connection: the Account row covers it when there is one. */
  account: boolean;
  /** For a list: the items are numbers. */
  numeric: boolean;
  /** A field that holds the id of a thing (a channel, a mailbox, an agent...): the id's prefix. It is picked by name, never typed. */
  ref?: string;
}

const ACCOUNT = new Set(["connectionId", "mailboxId", "numberId", "connector"]);
const LONG = new Set([
  "body",
  "text",
  "prompt",
  "description",
  "message",
  "summary",
  "source",
  "html",
  "agenda",
  "content",
]);

function typeName(prop: Record<string, unknown>): string {
  const raw = prop["type"];
  const name = Array.isArray(raw) ? raw.find((x) => x !== "null") : raw;
  return typeof name === "string" ? name : "";
}

function isWho(prop: Record<string, unknown>): boolean {
  const p = prop["properties"];
  if (!isRec(p) || !isRec(p["kind"]) || !isRec(p["id"])) return false;
  return Array.isArray(p["kind"]["enum"]) && p["kind"]["enum"].includes("person");
}

/** One control for each property of the schema, required ones first. Every property gets one: a type the form has no special control for gets a JSON box. */
export function controlsFor(schema: unknown): Control[] {
  if (!isRec(schema) || !isRec(schema["properties"])) return [];
  const required = new Set(requiredOf(schema));
  const out: Control[] = [];
  for (const [name, raw] of Object.entries(schema["properties"])) {
    const prop = isRec(raw) ? raw : {};
    const t = typeName(prop);
    const options = Array.isArray(prop["enum"]) ? prop["enum"].filter((x): x is string => typeof x === "string") : [];
    const examples = Array.isArray(prop["examples"]) ? prop["examples"] : [];
    const example = typeof examples[0] === "string" ? examples[0] : "";
    // templating syntax is never shown to a person: data comes in by "Insert data" (AUTOMATIONS-BUILD-RC29, round two, item 2)
    const description =
      typeof prop["description"] === "string" && prop["description"] !== "Any JSON value"
        ? prop["description"]
            .replace(/\s*Templating\b.*$/is, "")
            .replace(/\{\{[^}]*\}\}/g, "")
            .trim()
        : "";
    const items = isRec(prop["items"]) ? prop["items"] : {};
    const itemType = typeName(items);
    let kind: ControlKind = "json";
    let numeric = false;
    if (options.length > 0) kind = "choice";
    else if (isWho(prop)) kind = "who";
    else if (t === "string") kind = LONG.has(name) ? "multiline" : "text";
    else if (t === "integer" || t === "number") kind = "number";
    else if (t === "boolean") kind = "toggle";
    else if (
      t === "array" &&
      (itemType === "string" || itemType === "integer" || itemType === "number") &&
      !Array.isArray(items["enum"])
    ) {
      kind = "list";
      numeric = itemType !== "string";
    }
    const pattern =
      typeof prop["pattern"] === "string" ? /^\^([a-z]{2,4})_/.exec(prop["pattern"] as string)?.[1] : undefined;
    out.push({
      name,
      ...(pattern && t === "string" ? { ref: pattern } : {}),
      label: humanize(name),
      kind,
      required: required.has(name),
      options,
      account: ACCOUNT.has(name),
      numeric,
      placeholder:
        (isRawId(example) ? "" : example) ||
        (kind === "list" ? "One per line or separated by commas" : kind === "json" ? "JSON" : ""),
      hint: description,
    });
  }
  return [...out.filter((c) => c.required), ...out.filter((c) => !c.required)];
}

/** The text a control shows for the value the step holds. */
export function controlText(c: Control, v: unknown): string {
  if (v === undefined || v === null) return "";
  if (c.kind === "list") return Array.isArray(v) ? v.map((x) => String(x)).join("\n") : String(v);
  if (c.kind === "json" || c.kind === "who") return typeof v === "string" ? v : JSON.stringify(v, null, 2);
  return typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : JSON.stringify(v);
}

/** What typing `text` into a control writes. `undefined` removes the key. A problem keeps the old value and says why. */
export function controlValue(c: Control, text: string): { value: unknown } | { problem: string } {
  const t = text.trim();
  if (c.kind === "text" || c.kind === "multiline" || c.kind === "choice")
    return { value: text === "" ? undefined : text };
  if (c.kind === "toggle") return { value: t === "" ? undefined : t === "true" };
  if (c.kind === "number") {
    if (t === "") return { value: undefined };
    if (t.includes("{{")) return { value: t };
    const n = Number(t);
    return Number.isFinite(n) ? { value: n } : { problem: `${c.label} must be a number.` };
  }
  if (c.kind === "list") {
    const parts = t
      .split(/[\n,]/)
      .map((x) => x.trim())
      .filter((x) => x !== "");
    if (parts.length === 0) return { value: undefined };
    if (!c.numeric) return { value: parts };
    const nums = parts.map(Number);
    return nums.every((n) => Number.isFinite(n)) ? { value: nums } : { problem: `${c.label} must be numbers.` };
  }
  if (t === "") return { value: undefined };
  try {
    return { value: JSON.parse(t) as unknown };
  } catch {
    return { problem: "That is not valid JSON." };
  }
}

export function writeControl(
  input: Record<string, unknown>,
  c: Control,
  text: string,
): { input: Record<string, unknown> } | { problem: string } {
  const out = controlValue(c, text);
  if ("problem" in out) return out;
  const next = { ...input };
  if (out.value === undefined) delete next[c.name];
  else next[c.name] = out.value;
  return { input: next };
}

// ---------------------------------------------------------------- what a step is missing

/** The extra fields the server asks for beyond the schema (a mailbox to send from, a number to text from, a connection for a request). */
const ALSO_REQUIRED: Record<string, readonly string[]> = {
  send_email: ["mailboxId"],
  send_sms: ["numberId"],
  connector_request: ["connector", "action", "connectionId"],
};
/** Lanes and paths live on the step, not in its input. */
const ON_THE_STEP = new Set(["paths", "branches"]);

export function missingFor(
  key: string,
  input: Record<string, unknown>,
  required: readonly string[],
  branches: number,
): string[] {
  const out: string[] = [];
  for (const name of [...required, ...(ALSO_REQUIRED[key] ?? [])]) {
    if (out.includes(name)) continue;
    if (ON_THE_STEP.has(name)) {
      if (branches === 0) out.push(name);
      continue;
    }
    if (!present(input[name])) out.push(name);
  }
  return out;
}


/**
 * A step's controls in the order a person thinks, from the table in form-table.ts: the listed fields first with their words (a short text becomes a long one where the table says so), the rest under
 * Details with plain words. A kind with no entry keeps the schema's order. Account fields are never listed: the Account row covers them.
 */
export function arrangeControls(key: string, controls: readonly Control[]): { main: Control[]; details: Control[] } {
  const spec = fieldsOf(key);
  if (!spec) return { main: [...controls], details: [] };
  const by = new Map(controls.map((c) => [c.name, c] as const));
  const main: Control[] = [];
  const details: Control[] = [];
  const used = new Set<string>();
  for (const f of spec) {
    const c = by.get(f.name);
    if (!c) continue;
    used.add(f.name);
    const next: Control = { ...c, label: f.label, kind: f.long && c.kind === "text" ? "multiline" : c.kind };
    // a needed field is never tucked away: it shows whatever the table says
    (f.details && !c.required ? details : main).push(next);
  }
  for (const c of controls) if (!used.has(c.name) && !c.account) (c.required ? main : details).push(c);
  return { main, details };
}
