// The table's pure parts: which columns fit, how values order, which rows match, which rows are in view. No DOM, no state.
import type { Cell, SortSpec, TableColumn, TableRow } from "./types.ts";

const GUTTER = 24;

/** Keep the columns that fit in `width` pixels. The first column always stays; the rest stay in order of `drop` (1 stays longest) while their `min` widths fit. Original order is kept. */
export function columnsFor(columns: readonly TableColumn[], width: number): TableColumn[] {
  const first = columns[0];
  if (!first) return [];
  if (width <= 0) return [...columns];
  let room = width - GUTTER - (first.min ?? 96);
  const keep = new Set<TableColumn>([first]);
  const rest = columns
    .slice(1)
    .map((c, i) => ({ c, i }))
    .sort((a, b) => (a.c.drop ?? 1) - (b.c.drop ?? 1) || a.i - b.i);
  for (const { c } of rest) {
    const need = c.min ?? 96;
    if (need <= room) {
      keep.add(c);
      room -= need;
    }
  }
  return columns.filter((c) => keep.has(c));
}

const text = (v: Cell): string => (v == null ? "" : String(v));

/** Order two values: numbers as numbers, everything else as words with digits read as numbers, empty last. */
export function compareCells(a: Cell, b: Cell): number {
  const ea = a == null || a === "";
  const eb = b == null || b === "";
  if (ea || eb) return ea === eb ? 0 : ea ? 1 : -1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return text(a).localeCompare(text(b), undefined, { numeric: true, sensitivity: "base" });
}

/** A column's value in a row: worked out by the column's own function when it has one. */
export const cellValue = (c: TableColumn, r: TableRow): Cell => (c.value ? c.value(r) : r[c.key]);

export function sortRows(rows: readonly TableRow[], sort: SortSpec | null | undefined, columns: readonly TableColumn[] = []): TableRow[] {
  if (!sort) return [...rows];
  const d = sort.dir;
  const col = columns.find((c) => c.key === sort.key);
  const get = (r: TableRow): Cell => (col ? cellValue(col, r) : r[sort.key]);
  return rows
    .map((r, i) => ({ r, i }))
    .sort((x, y) => d * compareCells(get(x.r), get(y.r)) || x.i - y.i)
    .map((x) => x.r);
}

/** Rows where every word of `query` is found in some shown value. */
export function filterRows(rows: readonly TableRow[], columns: readonly TableColumn[], query: string): TableRow[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...rows];
  return rows.filter((r) => {
    const hay = columns.map((c) => (c.format ? c.format(cellValue(c, r), r) : text(cellValue(c, r))).toLowerCase()).join("\n");
    return words.every((w) => hay.includes(w));
  });
}

export interface Range {
  start: number;
  end: number;
}

/** The rows to draw for a scroll position: those in view plus `buffer` on each side. */
export function windowRange(total: number, rowHeight: number, scrollTop: number, viewHeight: number, buffer = 6): Range {
  if (total <= 0 || rowHeight <= 0) return { start: 0, end: 0 };
  const first = Math.floor(Math.max(0, scrollTop) / rowHeight);
  const last = Math.ceil((Math.max(0, scrollTop) + Math.max(0, viewHeight)) / rowHeight);
  return { start: Math.max(0, first - buffer), end: Math.min(total, last + buffer) };
}

/** Where the person's number or word goes: "12" for a number column is 12, a blank clears it. */
export function parseValue(column: TableColumn, raw: string): Cell {
  const t = raw.trim();
  if (column.kind === "number") {
    if (!t) return "";
    const n = Number(t.replace(/[,$\s]/g, ""));
    return Number.isFinite(n) ? n : raw;
  }
  return raw;
}

/** A column's total over some rows, as text: "" when the column has no aggregate or nothing to add up. */
export function aggregateOf(c: TableColumn, rows: readonly TableRow[]): string {
  const a = c.aggregate;
  if (!a) return "";
  if (a === "count") return String(rows.length);
  const nums = rows.map((r) => cellValue(c, r)).filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  if (!nums.length) return "";
  const sum = nums.reduce((x, y) => x + y, 0);
  const out = a === "sum" ? sum : a === "avg" ? sum / nums.length : a === "min" ? Math.min(...nums) : Math.max(...nums);
  return (Math.round(out * 100) / 100).toLocaleString("en-US");
}
