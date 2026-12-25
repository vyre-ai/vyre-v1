// A workbook sheet as the cells a person sees: every value stands where it stands in the sheet, written the way the sheet writes it. Also the headings the sheet capabilities name columns by.

/** Data rows the file page draws at most; one more row on top is the sheet's first row. */
export const VIEW_ROWS = 500;
/** A sheet wider than this is left to Download: drawing it would not help anyone. */
const VIEW_COLUMNS = 200;

export interface ViewCell {
  value: unknown;
  isMerged: boolean;
  address: string;
  master: { address: string };
  numFmt?: string;
}
export interface ViewSheet {
  eachRow(fn: (row: { eachCell(fn: (cell: ViewCell, column: number) => void): void }, rowNumber: number) => void): void;
}

function dateText(d: Date): string {
  if (Number.isNaN(d.getTime())) return "";
  const iso = d.toISOString();
  // a time with no day is kept by the sheet as a moment in 1899
  if (d.getUTCFullYear() === 1899) return iso.slice(11, 16);
  return iso.slice(11, 16) === "00:00" ? iso.slice(0, 10) : `${iso.slice(0, 10)} ${iso.slice(11, 16)}`;
}

function numberText(n: number, format: string): string {
  const percent = /0(\.0+)?%/.exec(format);
  if (percent) return `${(n * 100).toFixed(percent[1] ? percent[1].length - 1 : 0)}%`;
  return zeroPadded(n, format) ?? String(n);
}

/** A number the sheet writes with leading zeros (a postcode, a customer number), written that way. Null: any other. */
export function zeroPadded(n: number, format: string): string | null {
  return /^0{2,}$/.test(format) && Number.isInteger(n) && n >= 0 ? String(n).padStart(format.length, "0") : null;
}

/** One value as text. Null: there is nothing true to show, a formula with no stored answer. */
function valueText(v: unknown, format: string): string | null {
  if (v === null || v === undefined) return "";
  if (typeof v === "string") return v;
  if (typeof v === "number") return numberText(v, format);
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  if (v instanceof Date) return dateText(v);
  const o = v as Record<string, unknown>;
  if (o.formula !== undefined || o.sharedFormula !== undefined)
    return o.result === undefined ? null : valueText(o.result, format);
  if (Array.isArray(o.richText)) return (o.richText as { text?: unknown }[]).map((p) => String(p.text ?? "")).join("");
  if (o.text !== undefined) return valueText(o.text, format);
  if (typeof o.error === "string") return o.error;
  return null;
}

/**
 * The sheet by place, from its first row and column: at most VIEW_ROWS rows under the first, and how many rows there are
 * under it in all. Merged cells say their value once, where it is written. Null: this sheet can not be shown truly.
 */
export function cellsInPlace(ws: ViewSheet): { rows: string[][]; total: number } | null {
  const found = new Map<number, Map<number, string>>();
  let last = 0;
  let width = 0;
  let unknown = false;
  ws.eachRow((row, r) => {
    row.eachCell((cell, c) => {
      if (cell.isMerged && cell.master.address !== cell.address) return;
      const text = valueText(cell.value, cell.numFmt ?? "");
      if (text === null) unknown = true;
      if (!text) return;
      if (r > last) last = r;
      if (c > width) width = c;
      if (r > VIEW_ROWS + 1) return;
      const line = found.get(r) ?? new Map<number, string>();
      found.set(r, line.set(c, text));
    });
  });
  if (unknown || width === 0 || width > VIEW_COLUMNS) return null;
  const rows = Array.from({ length: Math.min(last, VIEW_ROWS + 1) }, (_, r) =>
    Array.from({ length: width }, (_, c) => found.get(r + 1)?.get(c + 1) ?? ""),
  );
  return { rows, total: last - 1 };
}

/**
 * The name each column goes by. A row is read as an object, so two columns may never share a name: a repeated heading
 * gets a number, and an empty one is named after its place.
 */
export function columnNames(headings: readonly string[]): string[] {
  const taken = new Set<string>(["__proto__"]);
  return headings.map((heading, i) => {
    const base = heading.trim() || `Column ${i + 1}`;
    let name = base;
    for (let n = 2; taken.has(name); n++) name = `${base} (${n})`;
    taken.add(name);
    return name;
  });
}
