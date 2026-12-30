// A step of the search clean-up that fails is not taken as done: the Trash entry stays and the next run finishes the work.
import { test } from "node:test";
import assert from "node:assert/strict";
import { boot, drop, expire, fill, left, sql } from "./support/purge-search.ts";

boot("searchstop");

test("a clean-up of the search index that fails is not taken as done: it stays in the Trash and the next run finishes it", async () => {
  await fill("tp_stop", "stop", 200);
  await drop("d-tp_stop", [{ op: "field.drop", type: "tp_stop", field: "note" }]);
  // something in the way of the last step, as a full disk or a locked file would be
  sql("modules.db", "CREATE VIEW sc_wipe AS SELECT 1 AS b");
  await expire("tp_stop");
  assert.equal(sql("space.db", "SELECT 1 FROM sc_trash WHERE type = ?", "tp_stop").length, 1, "still owed");
  sql("modules.db", "DROP VIEW sc_wipe");
  await expire("tp_stop");
  assert.equal(sql("space.db", "SELECT 1 FROM sc_trash WHERE type = ?", "tp_stop").length, 0);
  assert.deepEqual(left("stop"), []);
});

// the two steps before that one: taking the removed records' entries out of the index, and reading the records again into it. One run of the clean-up with the step broken, then whole again.
// A broken removal is a trigger in the way; a broken reading by hiding a column only the reading asks for.
const BROKEN = [
  ["removing the old entries", "del", "field.drop", "CREATE TRIGGER zz_stop BEFORE DELETE ON search_docs BEGIN SELECT RAISE(ABORT, 'disk I/O error'); END", "DROP TRIGGER zz_stop"],
  ["reading the records again", "rea", "field.drop", "ALTER TABLE search_docs RENAME COLUMN record_type TO zz_hidden", "ALTER TABLE search_docs RENAME COLUMN zz_hidden TO record_type"],
] as const;
for (const [step, what, op, breakIt, mend] of BROKEN) {
  test(`a purge where ${step} fails stays in the Trash and the next run finishes it`, async () => {
    const type = `tp_${what}`;
    await fill(type, what, 200);
    await drop(`d-${type}`, op === "field.drop" ? [{ op, type, field: "note" }] : [{ op, type }]);
    sql("modules.db", breakIt);
    await expire(type, 1);
    const owed = sql("space.db", "SELECT 1 FROM sc_trash WHERE type = ?", type).length;
    sql("modules.db", mend);
    assert.equal(owed, 1, "still owed");
    await expire(type);
    assert.equal(sql("space.db", "SELECT 1 FROM sc_trash WHERE type = ?", type).length, 0);
    assert.deepEqual(left(what), []);
  });
}
