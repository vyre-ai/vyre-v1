// What a table keeps from an agent (Redaction for AI). An agent reads [REDACTED] in a hidden cell, so nothing it asks for may tell what stands there: not a filter, not a search for a row, not "only if it still
// says 20", not a change. The answer is worked out from where the hidden cells are and never from what the agent sent, so a right guess is answered like a wrong one.
import type { Ctx } from "../../../packages/contracts/src/ctx.ts";
import { REDACTED, scrubAll } from "../../../lib/redact.ts";
import { type Grid, gridOf, rowOf } from "./sheets.ts";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const digits = (t: string): string => t.replace(/[^\d.-]/g, "");

/** Does a cell or a column name hold hidden words? A mark drawn over several cells hides its piece of each. */
export function hiddenIn(grid: Grid, texts: readonly string[]): (v: unknown) => boolean {
  const all = [...grid.columns, ...grid.rows.flat().map(String)];
  const tests = texts.map((t): ((s: string) => boolean) => {
    if (all.some((s) => s.includes(t))) return (s) => s.includes(t);
    const parts = t.split(/[\t\r\n,;|"]+/).map((p) => p.trim()).filter(Boolean);
    const first = parts[0],
      last = parts[parts.length - 1];
    if (first === undefined || last === undefined) return () => false;
    if (parts.length === 1) return (s) => s.includes(first);
    return (s) => s !== "" && (s.endsWith(first) || s.startsWith(last) || parts.includes(s.trim()));
  });
  const numbers = new Set(texts.map(digits).filter((n) => /\d/.test(n)));
  return (v) => {
    const s = String(v ?? "");
    return tests.some((hit) => hit(s)) || (typeof v === "number" && numbers.has(s));
  };
}

/** Rows as an agent reads them: also a number, a column name and a piece of a longer mark are blacked out. */
export function rowsForAgent(out: Obj, grid: Grid, texts: readonly string[]): Obj {
  if (!Array.isArray(out.rows)) return out;
  const hidden = hiddenIn(grid, texts);
  const shown = (v: unknown): unknown => {
    if (!hidden(v)) return v;
    const s = typeof v === "string" ? scrubAll(v, texts) : REDACTED;
    return s === v ? REDACTED : s;
  };
  const names = new Map<string, string>();
  for (const c of grid.columns) {
    const base = String(shown(c));
    let name = base;
    for (let n = 2; [...names.values()].includes(name); n++) name = `${base} ${n}`;
    names.set(c, name);
  }
  const rows = out.rows.map((r: unknown) =>
    isObj(r) && isObj(r.values)
      ? { ...r, values: Object.fromEntries(Object.entries(r.values).map(([k, v]) => [names.get(k) ?? REDACTED, shown(v)])) }
      : r,
  );
  return { ...out, rows };
}

/** What in this call rests on a hidden cell: the column, or "" when the column's own name is hidden. Null when nothing does. */
export async function restsOnHidden(ctx: Ctx, cap: string, input: Obj, texts: readonly string[]): Promise<string | null> {
  const table = await gridOf(ctx, input);
  if (!table) return null;
  const { grid } = table;
  const hidden = hiddenIn(grid, texts);
  const keys = (v: unknown): string[] => (isObj(v) ? Object.keys(v) : []);
  const looked = [
    ...(cap === "sheets.read_rows" ? keys(input.where) : []),
    ...(cap === "sheets.upsert_row" && Array.isArray(input.match) ? input.match.map((m) => String(m).trim()) : []),
    ...(isObj(input.key) && typeof input.key.column === "string" ? [input.key.column] : []),
  ];
  const touched = cap === "sheets.delete_row" ? grid.columns : [...keys(input.values), ...keys(input.expect)];
  const someNameHidden = grid.columns.some(hidden);
  for (const c of cap === "sheets.delete_row" ? looked : [...looked, ...touched]) {
    const at = grid.columns.indexOf(c);
    if (someNameHidden && (at < 0 || hidden(c))) return "";
  }
  for (const c of looked) {
    const at = grid.columns.indexOf(c);
    if (at >= 0 && grid.rows.some((r) => hidden(r[at]))) return c;
  }
  if (cap === "sheets.read_rows") return null;
  const row = grid.rows[rowOf(ctx, cap, table, input)];
  if (!row) return null;
  return touched.find((c) => grid.columns.includes(c) && hidden(row[grid.columns.indexOf(c)])) ?? null;
}
