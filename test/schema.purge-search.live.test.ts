// What a dropped field (or type) held is gone from the search index file once the 30 days are over. A small index merges by itself; this one is big enough to have several parts and unused space, where the
// removed words stayed (raw bytes of every database file are read).
import { test } from "node:test";
import assert from "node:assert/strict";
import { boot, drop, expire, files, fill, left, settle } from "./support/purge-search.ts";

boot("searchpurge");

for (const what of ["field", "type"] as const) {
  test(`after a dropped ${what} is removed for good its words are not in the search index, also on a bigger index`, async () => {
    const type = `tp_${what}`;
    await fill(type, what, 600);
    await drop(`d-${type}`, what === "field" ? [{ op: "field.drop", type, field: "note" }] : [{ op: "type.drop", type }]);
    await expire(type);
    assert.deepEqual(left(what), []);
  });
}
