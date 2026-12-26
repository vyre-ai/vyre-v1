// How a column of a company's own table is shown and changed, from what the server says about the field: its choices by name, and which columns can not be typed into here.
import { whoName } from "../../../../lib/who.ts";
import type { Cell, ColDef } from "./queries.ts";

export interface FieldDef {
  key: string;
  type: string;
  title: string;
  options?: Record<string, unknown>;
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
const SHAPED = /^(multichoice|money|relation|duration|address|files|signature|sealed|button)$/i;

/** The choices the server lists, each once. Two with the same title also show their key, so a press never saves the wrong one. */
function choicesIn(options: Record<string, unknown> | undefined): Choice[] {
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
  const c: ColDef = { k: f.key, t: f.title, w: first ? "minmax(150px,1.7fr)" : "96px" };
  if (NUM.test(f.type)) {
    c.num = 1;
    c.ty = "num";
    if (/money|currency/i.test(f.type)) c.money = 1;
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
  const choices = c.choices ? [] : choicesIn(f.options);
  if (choices.length) c.choices = choices;
  return c;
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
