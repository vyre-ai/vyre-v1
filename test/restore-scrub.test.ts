import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { scrubRestoredDatabases } from "../host/src/seams/backup.ts";
import { openDb } from "../host/src/daemon/sqlite.ts";
import { startCheckpointer } from "../host/src/daemon/checkpointer.ts";

test("clearing erased words after a restore says so when another program is reading the database, and does not pass for done", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-scrub-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, "modules.db");
  const writer = new DatabaseSync(file);
  writer.exec("PRAGMA journal_mode = WAL; CREATE TABLE note (words TEXT); INSERT INTO note VALUES ('erased words')");
  const reader = new DatabaseSync(file);
  reader.exec("BEGIN");
  reader.prepare("SELECT * FROM note").all();
  writer.exec("DELETE FROM note");
  assert.throws(() => scrubRestoredDatabases(root), /could not be cleared from modules\.db/);
  reader.exec("COMMIT");
  reader.close();
  writer.close();
  scrubRestoredDatabases(root);
  assert.equal(fs.readFileSync(file).includes("erased words"), false, "with the reader gone, the words are gone");
});

test("clearing erased words after a restore does not give up because Vyre's own background helper is at the same file", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-scrub-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, "modules.db");
  const main = openDb(file);
  main.exec("CREATE TABLE note (words TEXT)");
  main.tx(() => {
    for (let i = 0; i < 20000; i++) main.run("INSERT INTO note VALUES (?)", "word ".repeat(200));
  });
  const helper = startCheckpointer(main, file);
  t.after(async () => {
    await helper.stop();
    main.close();
  });
  // the helper meets a single clean-up only sometimes, so it is run many times
  for (let i = 0; i < 20; i++) scrubRestoredDatabases(root);
});
