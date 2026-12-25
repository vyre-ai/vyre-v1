// A CSV, TSV or Excel file on the file page, to read: the first sheet as a table, and the names of the others. The server has already read the cells; here they are only set as text.
import { delimiterOf } from "../../../../lib/delimiter.ts";
import { parseCsv } from "../files/google-text.ts";
import type { ViewFile } from "./types.ts";

/** Rows drawn at most. */
export const SHEET_SHOWN = 500;

interface Read {
  file: { name: string; kind: string };
  text?: string;
  sheets?: readonly { name?: string; rows?: number }[];
}

const listed = (names: readonly string[]): string => (names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

/** Puts a sheet file's cells on the page. A file the server could not read stays as it was. */
export function fillSheet(out: ViewFile, vd: Read): void {
  if (vd.file.kind !== "spreadsheet" || vd.text === undefined) return;
  const text = vd.text.replace(/^\uFEFF/, "");
  const { cols, rows } = parseCsv(text, /\.(csv|tsv)$/i.test(vd.file.name) ? delimiterOf(vd.file.name, text) : ",");
  const shown = rows.slice(0, SHEET_SHOWN);
  const wide = shown.reduce((n, r) => Math.max(n, r.length), Math.max(cols.length, 1));
  const full = (r: readonly string[]): string[] => Array.from({ length: wide }, (_, i) => r[i] ?? "");
  out.kind = "sheet";
  out.sheet = { real: true, tabs: [{ name: "Sheet", head: full(cols), rows: shown.map((r) => full(r).map((v) => ({ v, f: "" }))) }] };
  const others = (vd.sheets ?? []).slice(1).flatMap((s) => (s.name ? [s.name] : []));
  const total = Math.max(vd.sheets?.[0]?.rows ?? 0, rows.length);
  out.lead = [
    others.length ? `This is the first sheet. Also in this file: ${listed(others)}.` : "",
    total > shown.length ? `Showing the first ${shown.length} rows of ${total}.` : "",
    "You can read it here.",
  ].filter(Boolean).join(" ");
}
