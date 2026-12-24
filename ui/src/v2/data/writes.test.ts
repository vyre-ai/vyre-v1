// A row just added: nothing reaches for it before the server has said which row it is.
import test from "node:test";
import assert from "node:assert/strict";
import { columnKey, newRow, rowId, withRowIds } from "./writes.ts";

test("a row just added is opened by the server's id, not by where it stands in the list", async () => {
  const row: Record<string, unknown> = { _i: 7 };
  let answer: (v: unknown) => void = () => undefined;
  newRow(row, new Promise((ok) => (answer = ok)));
  const got = rowId(row, "7");
  answer({ ok: true, id: "rec_new" });
  assert.equal(await got, "rec_new");
  assert.equal(row["id"], "rec_new");
});

test("a row that was not saved is not opened; a sample row keeps its number", async () => {
  const row: Record<string, unknown> = { _i: 7 };
  const refused = Promise.reject(new Error("no"));
  newRow(row, refused);
  assert.equal(await rowId(row, "7"), undefined);
  assert.equal(await rowId({ _i: 3 }, "3"), "3");
});

test("what is typed into a new row before the answer is sent with its id, not dropped", async () => {
  const row: Record<string, unknown> = { _i: 0 };
  let answer: (v: unknown) => void = () => undefined;
  newRow(row, new Promise((ok) => (answer = ok)));
  const cells = withRowIds([{ row: 0, key: "phone", value: "555" }], [row]);
  answer({ id: "rec_new" });
  assert.deepEqual(await cells, [{ row: 0, key: "phone", value: "555", rowId: "rec_new" }]);
});

test("a column's name becomes a key of its own", () => {
  assert.equal(columnKey("Due date", []), "added_due_date");
  assert.equal(columnKey("Due date", ["added_due_date"]), "added_due_date_2");
  assert.equal(columnKey("ขนาด", []), "added_column");
});
