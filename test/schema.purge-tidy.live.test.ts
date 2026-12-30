// The clean-up of a deleted field takes each record's search entry out and then tidies the index. Entries taken out and not yet tidied are all tidied in one
// statement that nothing else can run beside, so the clean-up tidies as it goes. Time is not measured here: what is counted is how many entries leave between two tidyings.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync, StatementSync } from "node:sqlite";
import { boot, drop, expire, fill, left, sql } from "./support/purge-search.ts";

boot("purge-tidy");

test("the clean-up of a field on many records tidies the search index at least every 1000 records", async () => {
  await fill("tidy", "t", 1200);
  await drop("d-tidy", [{ op: "field.drop", type: "tidy", field: "note" }]);

  let waiting = 0, most = 0, removed = 0;
  const run = StatementSync.prototype.run;
  const exec = DatabaseSync.prototype.exec;
  StatementSync.prototype.run = function (this: StatementSync, ...a: Parameters<StatementSync["run"]>) {
    const out = run.apply(this, a);
    if (this.sourceSQL.startsWith("DELETE FROM search_docs WHERE entity = ? AND id = ?")) {
      removed++;
      most = Math.max(most, ++waiting);
    }
    return out;
  };
  DatabaseSync.prototype.exec = function (this: DatabaseSync, text: string) {
    if (text.includes("VALUES('merge'")) waiting = 0;
    return exec.call(this, text);
  };
  try {
    await expire("tidy", 3);
  } finally {
    StatementSync.prototype.run = run;
    DatabaseSync.prototype.exec = exec;
  }
  assert.ok(removed >= 1200, `the clean-up took out the entries it was watched taking out (${removed})`);
  assert.ok(most <= 1000, `${most} entries waited for one tidying`);
  assert.deepEqual(left("t"), [], "no deleted word is left in the search file");
  assert.equal((sql("modules.db", "SELECT count(*) AS n FROM search_docs WHERE entity = 'record:tidy'")[0] as { n: number }).n, 1200, "the records are still found by search");
});
