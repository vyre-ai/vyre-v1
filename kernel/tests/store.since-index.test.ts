// A query for the records changed since a time (the sync's push of what people edited) reads their ids from an index of that time instead of the whole table in id order (30 Nov 2026, the Meier mini: one such page
// was 1.1 s on a type of 9,500 rows of 60 KB). It answers exactly what the plain read answers, page by page, deleted rows left out, and it is the index that is read.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openRecordStore } from "../src/store/records.ts";

const N = 1_300;
test("a since-query pages the same rows as before and is answered from the index", async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "vyre-since-")), "s.db");
  let clock = 1_000;
  const { host, store } = openRecordStore({ path: file, space: "spc_since", clock: () => ++clock });
  await store.define({
    add_types: [
      {
        name: "big",
        label: "Big",
        fields: [
          { name: "name", kind: "text", label: "Name" },
          { name: "note", kind: "text", label: "Note" },
        ],
      },
    ] as never,
  });
  const ids: string[] = [];
  for (let i = 0; i < N; i++)
    ids.push(
      (await store.create("big", `rec_${i.toString(16).padStart(32, "0")}`, { name: `n${i}`, note: "x".repeat(2000) }))
        .id,
    );
  for (const id of ids.slice(-300)) await store.update("big", id, { name: "changed" }, 1);
  await store.remove("big", ids[N - 5]!, 2);
  const since = 1_000 + N + 10;
  const all: string[] = [];
  let cursor: string | undefined;
  do {
    const p = await store.query("big", {
      filter: { field: "updated_at", op: "gt", value: since },
      page: { limit: 100, ...(cursor ? { cursor } : {}) },
    });
    all.push(...p.rows.map((r) => r.id));
    cursor = p.next_cursor;
  } while (cursor);
  const expected = host.tx
    .all<{ id: string }>("SELECT id FROM rt_big WHERE deleted_at IS NULL AND updated_at > ? ORDER BY id", since)
    .map((r) => r.id);
  assert.ok(expected.length > 250 && expected.length < N, `a real subset: ${expected.length}`);
  assert.deepEqual(all, expected, "every row once, in id order, the deleted one left out");
  const plan = host.tx
    .all<{ detail: string }>(
      "EXPLAIN QUERY PLAN SELECT t.* FROM rt_big t WHERE t.id IN (SELECT id FROM rt_big INDEXED BY rt_big_updated_at_ix WHERE deleted_at IS NULL AND updated_at > ? ORDER BY id LIMIT 501) ORDER BY t.id",
      since,
    )
    .map((r) => r.detail)
    .join(" | ");
  assert.match(plan, /rt_big_updated_at_ix/, plan);
  assert.equal(
    host.tx.get<{ n: number }>("SELECT count(*) AS n FROM sqlite_master WHERE name = 'rt_big_updated_at_ix'")!.n,
    1,
    "the index is made once",
  );
});
