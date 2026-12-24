// @loop-bound: this test asserts how long the event loop is held, so CI runs it in the loop-bound job on its own cores (check.yml), never in a shared shard (scripts/loop-bound.ts)
// The first document the index consumer put in after a start held the thread for 16 s on a firm of 275,000 documents (Larkin, 1 Dec 2026: search.fts, 15.9 s, again at every start): removing the old
// vector of that one document loaded every vector of the Space from the table in one stretch. A write now changes the table and the copy in memory only when that is loaded; the load is a reader's, a page
// at a time with the loop given back.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/harness.ts";
import { DIM, dropVector, ensure, forgetVectors, loadVectors, putDoc, vectorsOf, writeVector } from "../projections.ts";
import type { IndexDoc } from "../projections.ts";

const VECTORS = 40_000;
const doc = (id: string): IndexDoc => ({
  entity: "record:rt_matter",
  id,
  kind: "record",
  title: id,
  body: "x",
  link: `vyre://record/${id}`,
  label: 0,
  resource: { type: "record", id },
});

/** Samples the loop every 2 ms and keeps the longest gap: what a request waiting for the thread would have waited. */
function lagMeter() {
  let last = performance.now(),
    worst = 0;
  const t = setInterval(() => {
    const now = performance.now();
    worst = Math.max(worst, now - last - 2);
    last = now;
  }, 2);
  return {
    worst: (): number => worst,
    stop: (): void => clearInterval(t),
    reset: (): void => {
      last = performance.now();
      worst = 0;
    },
  };
}

test("the first document put in after a start does not load the vector index: removing its old vector holds the loop for a few milliseconds, and the index loads a page at a time when a reader asks", async () => {
  const h = harness();
  ensure(h.db);
  // one document with a vector, and a table of vectors the size of a big firm's (random bytes: nothing here scores them)
  putDoc(h.db, h.space, doc("rec_1"), 1);
  h.raw.run(
    `WITH RECURSIVE c(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM c WHERE n < ${VECTORS}) INSERT OR REPLACE INTO search_vectors (n, dim, vec) SELECT n, ${DIM}, randomblob(${DIM * 4}) FROM c`,
  );
  forgetVectors(h.space); // a start: nothing is in memory
  const meter = lagMeter();
  try {
    await new Promise((r) => setTimeout(r, 20));
    meter.reset();
    // the old vector of the first document leaves (what putDoc does for a document that is put in again)
    dropVector(h.db, h.space, 1);
    await new Promise((r) => setTimeout(r, 20));
    const dropped = meter.worst();
    assert.ok(dropped < 100, `removing one vector held the loop for ${Math.round(dropped)} ms (at most 100)`);
    assert.equal(rowsCount(h), VECTORS - 1, "and the row is gone from the table");
    // a reader loads the index, a page at a time
    meter.reset();
    const index = await loadVectors(h.db, h.space);
    const loaded = meter.worst();
    assert.equal(index.size, VECTORS - 1);
    assert.ok(loaded < 100, `the load held the loop for ${Math.round(loaded)} ms (at most 100)`);
    // what is written while the index is in memory is in it at once, and what was written during a load is in it too
    const v = new Float32Array(DIM).fill(1 / Math.sqrt(DIM));
    writeVector(h.db, h.space, VECTORS + 1, v);
    assert.equal((await loadVectors(h.db, h.space)).size, VECTORS);
  } finally {
    meter.stop();
  }
  assert.equal(vectorsOf(h.db, h.space).size, VECTORS, "the whole-table read still answers the same");
});

test("a vector written or dropped while the index is being loaded is in the loaded index", async () => {
  const h = harness();
  ensure(h.db);
  h.raw.run(
    `WITH RECURSIVE c(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM c WHERE n < 6000) INSERT OR REPLACE INTO search_vectors (n, dim, vec) SELECT n, ${DIM}, randomblob(${DIM * 4}) FROM c`,
  );
  forgetVectors(h.space);
  const loading = loadVectors(h.db, h.space);
  // the load has read its first page and given the loop back: these writes land in the middle of it, one behind its place and one ahead
  await new Promise((r) => setImmediate(r));
  dropVector(h.db, h.space, 1);
  dropVector(h.db, h.space, 5990);
  writeVector(h.db, h.space, 9000, new Float32Array(DIM).fill(1 / Math.sqrt(DIM)));
  const index = await loading;
  assert.equal(index.size, 6000 - 2 + 1);
  const again = await loadVectors(h.db, h.space);
  assert.equal(again.size, 6000 - 2 + 1);
  assert.equal(vectorsOf(h.db, h.space).size, 6000 - 2 + 1, "and a fresh read of the table agrees");
});

const rowsCount = (h: ReturnType<typeof harness>): number =>
  Number((h.raw.all("SELECT COUNT(*) AS c FROM search_vectors")[0] as { c: number }).c);
