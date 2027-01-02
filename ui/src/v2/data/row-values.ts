// The rows of a company's own table as plain values the page can sort, find, group and total: the server keeps money, people and times in shapes of their own.
import { figure } from "../dashboard/model.ts";
import type { Cell, ColDef, Row, TableDef } from "./queries.ts";

type Obj = Record<string, unknown>;
const list = (v: unknown): Obj[] => (Array.isArray(v) ? (v as Obj[]) : []);

/** Beside an amount stands its currency, and beside a row when it was made and last changed. */
const curKey = (c: ColDef): string => `${c.k}__cur`;
export const MADE = "__made";
export const CHANGED = "__changed";

/** People and agents as the choices of a column. A name two of them share is numbered, so a press never saves the wrong one. */
function peopleChoices(people: unknown, agents: unknown): Array<{ key: string; title: string }> {
  const seen = new Map<string, number>();
  return [...list(people), ...list(agents)]
    .filter((p) => typeof p["id"] === "string" && typeof p["name"] === "string" && p["name"])
    .map((p) => {
      const name = String(p["name"]);
      const n = (seen.get(name.toLowerCase()) ?? 0) + 1;
      seen.set(name.toLowerCase(), n);
      return { key: String(p["id"]), title: n > 1 ? `${name} (${n})` : name };
    });
}

/** One stored value as a plain one. Several choices stay a list: their column names each of them. */
function plain(v: unknown): Cell {
  if (Array.isArray(v) || v === null || typeof v !== "object") return v as Cell;
  const o = v as Obj;
  if (o["masked"] || o["sealed"]) return "Hidden";
  return Object.values(o).filter((x) => typeof x === "string" && x).join(", ") || null;
}

const stamped = (v: unknown): Cell => (typeof v === "number" ? new Date(v).toISOString() : plain(v));

/** The records a link names: the server keeps each as its id or as a vyre://space/type/id address. */
function linked(v: unknown): string[] {
  const all: unknown[] = Array.isArray(v) ? v : v === null || v === undefined ? [] : [v];
  return all.map((x) => (typeof x === "string" ? x : String((x as Obj | null)?.["urn"] ?? "").split("/").pop() ?? "")).filter(Boolean);
}

/** The name of each record of a table, by id: its first column is its title. */
export function recordNames(def: TableDef, rows: readonly Row[]): Map<string, string> {
  const title = def.cols[0]?.k ?? "";
  return new Map(rows.map((r) => [String(r["id"]), String(plain(r[title]) ?? "")]));
}

/** Beside a link stand the ids it holds. */
export const idsKey = (k: string): string => `${k}__ids`;

/** A link cell as it reads: each record by name, one the reader may not see as such. */
export const linkText = (ids: readonly string[], pick: ReadonlyArray<{ key: string; title: string }>): string | null => ids.map((id) => pick.find((p) => p.key === id)?.title || "Another record").join(", ") || null;

/** The records a link can take, by name. A name two of them share is numbered, so a tick never lands on the wrong one. */
export function picksOf(names: ReadonlyMap<string, string>): Array<{ key: string; title: string }> {
  const seen = new Map<string, number>();
  return [...names].map(([key, name]) => {
    const title = name || "No name";
    const n = (seen.get(title.toLowerCase()) ?? 0) + 1;
    seen.set(title.toLowerCase(), n);
    return { key, title: n > 1 ? `${title} (${n})` : title };
  });
}

/** The table and its rows, ready for the page. */
export function plainTable(def: TableDef, rows: readonly Row[], people: unknown, agents: unknown, tables: ReadonlyMap<string, ReadonlyMap<string, string>> = new Map()): { def: TableDef; rows: Row[] } {
  const names = peopleChoices(people, agents);
  const cols = def.cols.map((c): ColDef => (c.people ? { ...c, choices: names } : c.to ? { ...c, pick: picksOf(tables.get(c.to) ?? new Map()) } : { ...c }));
  const out = rows.map((r) => {
    const { [MADE]: made, [CHANGED]: changed, ...rest } = r;
    const row: Row = Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, plain(v)]));
    for (const c of cols) {
      const v: unknown = rest[c.k];
      if (c.money && v && typeof v === "object") {
        const m = v as { amount?: unknown; currency?: unknown };
        if (typeof m.amount !== "number") continue;
        row[c.k] = m.amount;
        row[curKey(c)] = typeof m.currency === "string" ? m.currency : "";
      } else if (c.to) {
        row[idsKey(c.k)] = linked(v).join(" ");
        row[c.k] = linkText(linked(v), c.pick ?? []);
      }
      else if (c.date) row[c.k] = stamped(v ?? (c.stamp === "made" ? made : c.stamp === "changed" ? changed : v));
    }
    return row;
  });
  for (const c of cols) {
    if (!c.money) continue;
    const used = new Set(out.filter((r) => typeof r[c.k] === "number").map((r) => String(r[curKey(c)] ?? "")));
    c.cur = used.size === 1 ? [...used][0] ?? "" : "";
  }
  return { def: { ...def, cols }, rows: out };
}

/** An amount in the currency its row says. */
export const amount = (c: ColDef, r: Row, v: Cell): string => (typeof v === "number" ? figure(v, String(r[curKey(c)] ?? c.cur ?? "")) : String(v ?? ""));

/** The sum or the average of a money column, one for each currency: two currencies are never added up. */
export function amountTotal(c: ColDef, rows: readonly Row[], average: boolean): string {
  const by = new Map<string, number[]>();
  for (const r of rows) {
    const v = r[c.k];
    if (typeof v !== "number") continue;
    const cur = String(r[curKey(c)] ?? "");
    by.set(cur, [...(by.get(cur) ?? []), v]);
  }
  if (!by.size) return figure(0, c.cur);
  return [...by]
    .map(([cur, vs]) => {
      const sum = vs.reduce((a, b) => a + b, 0);
      return figure(Math.round((average ? sum / vs.length : sum) * 100) / 100, cur);
    })
    .join(" and ");
}
