import test from "node:test";
import assert from "node:assert/strict";
import { fillSheet } from "./file-sheet.ts";
import type { ViewFile } from "./types.ts";

const shown = (name: string, text: string): string[][] => {
  const out = {} as ViewFile;
  fillSheet(out, { file: { name, kind: "spreadsheet" }, text });
  const tab = out.sheet!.tabs[0]!;
  return [[...tab.head], ...tab.rows.map((r) => r.map((c) => c.v))];
};

test("a CSV split by semicolons, as Excel saves it in much of Europe, shows its columns", () => {
  assert.deepEqual(shown("leads.csv", 'Name;City;Price\nMira;"Austin; TX";1,50\n'), [["Name", "City", "Price"], ["Mira", "Austin; TX", "1,50"]]);
});

test("a CSV split by commas stays so, also when a cell holds semicolons", () => {
  assert.deepEqual(shown("leads.csv", 'Name,Note\nMira,"a;b;c"\n'), [["Name", "Note"], ["Mira", "a;b;c"]]);
  assert.deepEqual(shown("leads.csv", '"a;b;c",Phone\n1,2\n'), [["a;b;c", "Phone"], ["1", "2"]]);
});

test("a workbook's cells are never split by a semicolon in a heading", () => {
  assert.deepEqual(shown("plan.xlsx", "a;b;c\nx\n"), [["a;b;c"], ["x"]]);
});
