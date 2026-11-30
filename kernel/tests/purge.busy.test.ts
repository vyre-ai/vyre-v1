// A purge of the events database (erasing a person, forgetting a field, forgetting an agent's kept answers) folds the journal in so the removed text is in no file. A truncating checkpoint that meets another
// connection's read answers "busy" and truncates nothing; these purges used to ignore the answer. Each test holds a read open on another thread for a moment while the purge runs (the folding asks again until it
// is not busy), then looks for the text in the database file and its journal.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { DatabaseSync } from "node:sqlite";
import { LogStore } from "../src/log/index.ts";
import { compact } from "../src/events/compact.ts";
import { forgetField } from "../src/events/forget-field.ts";
import { IdempotencyTable } from "../src/idempotency/table.ts";

const TRACE = "0123456789abcdef0123456789abcdef";
const WORD = "zqpurgebusy7788";

function dbFile(): { file: string; db: DatabaseSync } {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "vyre-purgebusy-")), "events.db");
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL");
  return { file, db };
}
const bytesOf = (file: string): string =>
  [file, `${file}-wal`]
    .filter((f) => fs.existsSync(f))
    .map((f) => fs.readFileSync(f).toString("latin1"))
    .join("\n");

/** Another thread opens a read snapshot of the database now and lets it go after `ms`; this resolves once the read is open. */
function holdReader(file: string, ms: number): Promise<void> {
  const code = `
    const { workerData, parentPort } = require("node:worker_threads");
    const { DatabaseSync } = require("node:sqlite");
    const db = new DatabaseSync(workerData.file);
    db.exec("BEGIN");
    db.prepare("SELECT count(*) FROM sqlite_master").get();
    parentPort.postMessage("open");
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, workerData.ms);
    db.exec("COMMIT");
    db.close();
  `;
  return new Promise((resolve, reject) => {
    const w = new Worker(code, { eval: true, workerData: { file, ms } });
    w.once("message", () => resolve());
    w.once("error", reject);
    w.unref();
  });
}

test("events.compact: the erased text is in no file even when a reader holds the journal while it folds it in", async () => {
  const { file, db } = dbFile();
  db.exec("PRAGMA wal_autocheckpoint = 0"); // the text stays in the journal until a fold takes it
  const store = new LogStore({ db, space: "sp_1", clock: () => 1_760_000_000_000 });
  store.appendBatch([
    {
      type: "record.created",
      sv: 1,
      trace_id: TRACE,
      actor: "usr_admin",
      vis: "space",
      entity: "record",
      entity_id: "rec_one",
      payload: { recordId: "rec_one", fields: { email: `${WORD}@example.test` } },
    },
  ]);
  assert.ok(bytesOf(file).includes(WORD), "control: the text is there before");
  await holdReader(file, 400);
  store.appendBatch([
    { type: "record.updated", sv: 1, trace_id: TRACE, actor: "usr_admin", vis: "space", payload: { n: 1 } },
  ]); // the reader's snapshot is now older than the end of the journal: a truncating checkpoint is busy until it ends
  await compact(store, { person: "usr_x", entities: [{ type: "record", id: "rec_one" }], identifiers: [WORD] }, { db });
  assert.equal(bytesOf(file).includes(WORD), false, "the erased text is not in the database file or its journal");
  db.close();
});

test("forgetField and forgetText: the blanked and the deleted answers are in no file even when a reader holds the journal", async () => {
  const { file, db } = dbFile();
  db.exec("CREATE TABLE idempotency (key TEXT PRIMARY KEY, principal TEXT, cap TEXT, result BLOB, at INTEGER)");
  const idem = new IdempotencyTable(db);
  const put = (key: string, rec: unknown): boolean =>
    idem.put(key, "usr_a", "records.create", { hash: "h", result: rec }, Date.now());
  put("k1", { record: { type: "tp_x", fields: { fa: `${WORD}-field`, keep: "stays" } } });
  put("k2", { note: `for ${WORD}-agent` });
  assert.ok(bytesOf(file).includes(`${WORD}-field`), "control: the field value is there before");
  await holdReader(file, 400);
  db.exec("INSERT INTO idempotency (key, principal, cap, result, at) VALUES ('later', 'u', 'c', x'00', 1)"); // moves the journal past the reader's snapshot
  assert.equal(forgetField(db, "tp_x", "fa"), 1);
  assert.equal(bytesOf(file).includes(`${WORD}-field`), false, "the blanked value is in no file");
  await holdReader(file, 400);
  db.exec("INSERT INTO idempotency (key, principal, cap, result, at) VALUES ('later2', 'u', 'c', x'00', 1)");
  assert.equal(idem.forgetText([`${WORD}-agent`]), 1);
  assert.equal(bytesOf(file).includes(`${WORD}-agent`), false, "the deleted answer is in no file");
  db.close();
});
