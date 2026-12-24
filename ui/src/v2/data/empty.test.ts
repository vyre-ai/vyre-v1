// What an empty table says: nothing is here yet, or nothing matches what was looked for.
import test from "node:test";
import assert from "node:assert/strict";
import { gridOptions, type GridParts } from "./grid-options.ts";

const table = (rows: number) =>
  gridOptions({
    Z: { TABLES: {}, f: { SP: () => ({}), effCols: () => [], view: () => [], isTableKind: () => true } },
    o: {},
    id: "companies",
    s: { rows: Array.from({ length: rows }, (_, i) => ({ _i: i })), sort: ["name", 1], fresh: new Set(), shown: 40 },
  } as unknown as GridParts);

test("a table with nothing in it says so, and does not ask for a shorter word", () => {
  assert.equal(table(0).emptyText, "Nothing here yet.");
});

test("a table whose rows are all filtered away says nothing matches", () => {
  assert.equal(table(3).emptyText, "Nothing matches. Try a shorter word.");
});
