// Deleting a row for good takes its words out of the list's search. It used not to, and since SQLite gives the newest row's number out again, the next new row ran into those words and was refused.
import test from "node:test";
import assert from "node:assert/strict";
import { mintRecordId } from "../../../lib/ids.ts";
import { openRecords } from "../impl.ts";
import { createPurgeHandlers } from "../handlers/purge.ts";
import { runSearch, warmSearch } from "../handlers/query.ts";
import { ITEM } from "../fixtures/seed.ts";

async function world() {
  const rec = openRecords({ space: "sp_search", path: ":memory:" });
  await rec.store.define({ add_types: [ITEM] });
  const tx = rec.host.tx;
  const make = async (name: string): Promise<string> => {
    const id = mintRecordId();
    await rec.store.create("item", id, { name, qty: 1, status: "open", code: name });
    return id;
  };
  const purge = createPurgeHandlers({ store: rec.store, tx });
  const forGood = (id: string): Promise<unknown> =>
    purge["records.purge"]({ trace: { traceId: "0123456789abcdef0123456789abcdef", spanId: "0123456789abcdef" }, now: () => 1_760_000_000_000, emit: () => undefined, call: async () => ({ held: [], overridden: false }) }, { type: "item", recordId: id, idempotencyKey: id });
  const found = (word: string): number => runSearch(tx, "item", word, {}).rows.length;
  /** Is the word still anywhere in what the index stores? */
  const stored = (word: string): boolean =>
    tx.all<{ block: Uint8Array }>("SELECT block FROM qx_item_fts_data").some((r) => Buffer.from(r.block ?? []).includes(word));
  return { tx, make, forGood, found, stored };
}

test("after the newest row is deleted for good, new rows are made and its words are gone", async () => {
  const w = await world();
  warmSearch(w.tx, "item");
  await w.make("ordinary");
  const gone = await w.make("zebrawood");
  assert.equal(w.found("zebrawood"), 1);
  await w.forGood(gone);
  assert.equal(w.stored("zebrawood"), false, "the index no longer holds the word");
  await w.make("replacement");
  assert.equal(w.found("replacement"), 1);
  assert.equal(w.found("zebrawood"), 0);
});

test("a list that is already blocked heals when its index is checked at start", async () => {
  const w = await world();
  warmSearch(w.tx, "item");
  await w.make("ordinary");
  const gone = await w.make("zebrawood");
  w.tx.exec('DROP TRIGGER "qx_item_fts_ad"'); // as every version before this one left it
  await w.forGood(gone);
  await assert.rejects(() => w.make("refused"), "the fault: no new row");
  // A start begins with nothing remembered, so the same store is checked through a new handle.
  warmSearch({ exec: w.tx.exec.bind(w.tx), run: w.tx.run.bind(w.tx), get: w.tx.get.bind(w.tx), all: w.tx.all.bind(w.tx) } as typeof w.tx, "item");
  await w.make("replacement");
  assert.equal(w.found("replacement"), 1);
  assert.equal(w.found("zebrawood"), 0);
  assert.equal(w.stored("zebrawood"), false);
});
