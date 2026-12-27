import assert from "node:assert/strict";
import test from "node:test";
import { hiddenIn, rowsForAgent } from "../handlers/sheet-hidden.ts";

const grid = { columns: ["Name", "Debt", "Elena"], rows: [["Dana Wolfe", 20, "x"], ["Ola", 200, "20 left"]] };

test("a hidden number, a hidden column name and a mark over several cells are blacked out of the rows", () => {
  const rows = [{ rowId: "r1_1", values: { Name: "Dana Wolfe", Debt: 20, Elena: "x" } }, { rowId: "r1_2", values: { Name: "Ola", Debt: 200, Elena: "20 left" } }];
  assert.deepEqual(rowsForAgent({ rows, total: 2 }, grid, ["20", "Elena"]), {
    rows: [
      { rowId: "r1_1", values: { Name: "Dana Wolfe", Debt: "[REDACTED]", "[REDACTED]": "x" } },
      { rowId: "r1_2", values: { Name: "Ola", Debt: "[REDACTED]", "[REDACTED]": "[REDACTED] left" } },
    ],
    total: 2,
  });
  const across = hiddenIn(grid, ["Wolfe,20"]);
  assert.deepEqual(["Dana Wolfe", 20, "Ola"].map(across), [true, true, false]);
  assert.equal(hiddenIn({ columns: ["Debt"], rows: [[1200]] }, ["$1,200"])(1200), true, "written with a sign and a comma");
});
