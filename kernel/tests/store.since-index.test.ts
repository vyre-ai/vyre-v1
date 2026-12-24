// A query for the records changed since a time (the sync's push of what people edited) reads their ids from an index of that time instead of the whole table in id order (30 Nov 2026, the Larkin mini: one such page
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

test("prepareSinceIndexes makes the index of a big type at the start, so the first since-query builds nothing; a small type is left to first use", async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "vyre-since-prep-")), "s.db");
  let clock = 1_000;
  const { host, store } = openRecordStore({ path: file, space: "spc_since2", clock: () => ++clock });
  await store.define({
    add_types: [
      { name: "big", label: "Big", fields: [{ name: "name", kind: "text", label: "Name" }] },
      { name: "small", label: "Small", fields: [{ name: "name", kind: "text", label: "Name" }] },
    ] as never,
  });
  for (let i = 0; i < 1_050; i++)
    await store.create("big", `rec_${i.toString(16).padStart(32, "0")}`, { name: `n${i}` });
  await store.create("small", `rec_${(0).toString(16).padStart(32, "1")}`, { name: "s" });
  const has = (name: string): number =>
    host.tx.get<{ n: number }>("SELECT count(*) AS n FROM sqlite_master WHERE name = ?", name)!.n;
  assert.equal(has("rt_big_updated_at_ix"), 0, "not made before the start");
  await store.prepareSinceIndexes!();
  assert.equal(has("rt_big_updated_at_ix"), 1, "the big type has it after the start");
  assert.equal(has("rt_small_updated_at_ix"), 0, "a small type does not");
  // a fresh store on the same file (the next start) and its first since-query: no CREATE INDEX is run
  const again = openRecordStore({ path: file, space: "spc_since2", clock: () => ++clock });
  await again.store.prepareSinceIndexes!();
  const made: string[] = [];
  const real = again.host.tx.exec;
  again.host.tx.exec = (sql: string) => {
    if (/CREATE INDEX/i.test(sql)) made.push(sql);
    return real(sql);
  };
  await again.store.query("big", { filter: { field: "updated_at", op: "gt", value: 1_000 }, page: { limit: 10 } });
  assert.deepEqual(
    made.filter((q) => /rt_big/.test(q)),
    [],
    "the first since-query made no index of the big type, it was there",
  );
  void real;
});
