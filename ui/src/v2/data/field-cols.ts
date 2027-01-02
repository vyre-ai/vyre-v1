// How a column of a company's own table is shown and changed, from what the server says about the field: its choices by name, and which columns can not be typed into here.
import { whoName } from "../../../../lib/who.ts";
import type { Cell, ColDef } from "./queries.ts";

export interface FieldDef {
  key: string;
  type: string;
  title: string;
  options?: Record<string, unknown>;
  required?: boolean;
  label?: string;
  writeOnlyBy?: string[];
}
type Choice = NonNullable<ColDef["choices"]>[number];

const NUM = /^(num|int|float|decimal|money|currency|rating|count)/i;
const DATE = /^(date|datetime|time|timestamp)/i;
const CHOICE = /^(select|enum|choice|status|stage)/i;
const PERSON = /^(person|user|owner|created_by|modified_by)$/i;
const STAMP: Record<string, "made" | "changed"> = { created_time: "made", modified_time: "changed" };
const YESNO = /^(checkbox|bool)/i;
// the server fills these in by itself
const FILLED = /^(lookup|rollup|formula|autonumber|created_|modified_)/i;
// the server keeps these as more than one plain value, so typed text would be the wrong kind
const SHAPED = /^(multichoice|relation|duration|address|files|signature|sealed|button)$/i;

// the kinds that need nothing more than a name: choices, money and links to other tables have settings of their own, asked when added
export const CURRENCIES = ["USD", "EUR", "GBP", "THB", "AUD", "CAD", "SGD", "AED", "INR", "JPY"] as const;
export const KINDS: ReadonlyArray<readonly [string, string]> = [["text", "Words"], ["longtext", "Long text"], ["number", "Number"], ["datetime", "Date"], ["checkbox", "Yes or no"], ["person", "Person"], ["email", "Email"], ["phone", "Phone"], ["url", "Web address"]];
/** The kinds the add-column box offers: those, money, which asks for its currency, and a choice or stages, which ask for their list. */
export const NEW_KINDS: ReadonlyArray<readonly [string, string]> = [...KINDS.slice(0, 3), ["money", "Money"], ...KINDS.slice(3, 5), ["choice", "Choice"], ["status", "Stages"], ...KINDS.slice(5), ["link", "Link"]];
/** "Small, Large" as the choices the server keeps: blanks and repeats dropped, each with its own key. */
export function choicesFrom(typed: string): Choice[] {
  const out: Choice[] = [];
  for (const title of typed.split(",").map((x) => x.trim()).filter(Boolean)) {
    if (out.some((c) => c.title.toLowerCase() === title.toLowerCase())) continue;
    const base = title.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "choice";
    let key = base;
    for (let n = 2; out.some((c) => c.key === key); n++) key = `${base}_${n}`;
    out.push({ key, title });
  }
  return out;
}
// the server never reads these into an email (same list as the schema module)
const NOT_IN_EMAILS = /^(sealed|files|signature|button|relation|person|created_by|modified_by|formula|rollup|lookup)$/;

/** What a column's menu needs to know. mail is null where the value can never go in an email. */
function setOf(f: FieldDef): NonNullable<ColDef["set"]> {
  const never = NOT_IN_EMAILS.test(f.type) || !["public", "internal"].includes(f.label ?? "internal") || (f.writeOnlyBy?.length ?? 0) > 0;
  return { kind: f.type, req: f.required === true, mail: never ? null : f.options?.["mergeable"] === true, ...(f.label ? { label: f.label } : {}) };
}

/** The choices the server lists, each once. Two with the same title also show their key, so a press never saves the wrong one. */
export function choicesIn(options: Record<string, unknown> | undefined): Choice[] {
  const raw = options?.["stages"] ?? options?.["choices"];
  const all = new Map<string, string>();
  for (const x of Array.isArray(raw) ? (raw as unknown[]) : []) {
    const c = (typeof x === "string" ? { key: x } : (x ?? {})) as { key?: unknown; title?: unknown };
    if (typeof c.key === "string" && !all.has(c.key)) all.set(c.key, typeof c.title === "string" && c.title ? c.title : c.key);
  }
  const titles = [...all.values()].map((t) => t.toLowerCase());
  return [...all].map(([key, title]) => ({ key, title: titles.filter((t) => t === title.toLowerCase()).length > 1 ? `${title} (${key})` : title }));
}

export function colOf(f: FieldDef, first: boolean): ColDef {
  const c: ColDef = { k: f.key, t: f.title, w: first ? "minmax(150px,1.7fr)" : "96px", set: setOf(f) };
  if (NUM.test(f.type)) {
    c.num = 1;
    c.ty = "num";
    if (/money|currency/i.test(f.type)) {
      const cur = f.options?.["currency"];
      c.money = 1;
      c.cur = ""; // each row says its own; without this the page draws its sample dollars
      // what an amount typed into an empty cell is counted in
      c.unit = typeof cur === "string" && /^[A-Z]{3}$/.test(cur) ? cur : "USD";
    }
  } else if (DATE.test(f.type) || STAMP[f.type]) {
    const stamp = STAMP[f.type];
    c.date = "abs";
    c.ty = stamp ? "ago" : "ahead";
    c.r = 1;
    if (stamp) c.stamp = stamp;
  } else if (PERSON.test(f.type)) {
    c.ty = "enum";
    c.people = 1;
  } else if (YESNO.test(f.type)) {
    c.ty = "enum";
    c.yesno = 1;
    c.choices = [{ key: "true", title: "Yes" }, { key: "false", title: "No" }];
  } else if (CHOICE.test(f.type)) c.ty = "enum";
  else if (f.type === "relation" && typeof f.options?.["target"] === "string") c.to = f.options["target"];
  if (/^(select|enum|choice|status)$/i.test(f.type)) c.opts = f.options ?? {};
  const choices = c.choices ? [] : choicesIn(f.options);
  if (choices.length) c.choices = choices;
  return c;
}

/** Where a column keeps its list: a status column calls its choices stages. */
export const listOf = (options: Record<string, unknown>): "stages" | "choices" => (Array.isArray(options["stages"]) ? "stages" : "choices");

/** The choices a column keeps, as they are written: key, title and whatever else is on each. */
export function choiceEntries(options: Record<string, unknown>): Array<Record<string, unknown> & Choice> {
  const raw = options[listOf(options)];
  return (Array.isArray(raw) ? (raw as unknown[]) : []).flatMap((x) => {
    const o = (typeof x === "string" ? { key: x } : (x ?? {})) as Record<string, unknown>;
    return typeof o["key"] === "string" ? [{ ...o, key: o["key"], title: typeof o["title"] === "string" && o["title"] ? o["title"] : o["key"] }] : [];
  });
}

/** A column's options with its choices renamed and added to, or why they can not be saved. Keys never change, so each record keeps its choice. */
export function withChoices(options: Record<string, unknown>, titles: readonly string[], added: string): { options: Record<string, unknown> } | { why: string } {
  const word = listOf(options) === "stages" ? "stage" : "choice";
  const choices = choiceEntries(options).map((c, i) => ({ ...c, title: (titles[i] ?? c.title).trim() }));
  if (choices.some((c) => !c.title)) return { why: `A ${word} needs a name.` };
  const seen = new Set<string>();
  for (const c of choices) {
    if (seen.has(c.title.toLowerCase())) return { why: `Two ${word}s are both called ${c.title}.` };
    seen.add(c.title.toLowerCase());
  }
  for (const n of choicesFrom(added)) {
    if (seen.has(n.title.toLowerCase())) continue;
    let key = n.key;
    for (let i = 2; choices.some((c) => c.key === key); i++) key = `${n.key}_${i}`;
    choices.push({ key, title: n.title });
    seen.add(n.title.toLowerCase());
  }
  return { options: { ...options, [listOf(options)]: choices } };
}

/** Why each column that can not be typed into here can not. */
export function lockedOf(fields: readonly FieldDef[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of fields) {
    if (FILLED.test(f.type)) out[f.key] = `${f.title} is filled in by itself.`;
    else if (SHAPED.test(f.type)) out[f.key] = `${f.title} can not be typed here. Ask your agent to change it.`;
  }
  return out;
}

/** What a person reads for a stored value: the title of the choice, and every title when there are several. */
export function labelOf(c: ColDef, v: unknown): string {
  if (Array.isArray(v)) return v.map((x) => labelOf(c, x)).join(", ");
  const s = String(v ?? "");
  const id = c.people ? (/(usr|agt)_[A-Za-z0-9]+/.exec(s)?.[0] ?? "") : "";
  return c.choices?.find((x) => x.key === (id || s))?.title ?? (id ? whoName(id) : s);
}

/** Where a value stands among the choices of its column. One that is no longer a choice comes after them. */
export function placeOf(c: ColDef, v: Cell): Cell {
  if (!c.choices || v == null) return v;
  const i = c.choices.findIndex((x) => x.key === String(v));
  return i < 0 ? c.choices.length : i;
}

/** What is saved for a title a person picked. */
export function keyOf(c: ColDef, title: string): Cell {
  const key = c.choices?.find((x) => x.title === title)?.key ?? title;
  return c.yesno ? key === "true" : key;
}
