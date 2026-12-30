// What a dropped table leaves in a SQLite file is overwritten: the bytes are read from the file itself.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { wipeFreePages } from "../../../lib/wipe-free.ts";
const wipeAll = (db: Parameters<typeof wipeFreePages>[0], turn: () => Promise<unknown>): Promise<void> => wipeFreePages(db, turn, () => performance.now());

const VALUE = "secretvalue-kept-by-nobody";

function dirty(): { db: DatabaseSync; file: string; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), "wipe-"));
  const file = join(dir, "s.db");
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA secure_delete = FAST");
  db.exec("CREATE TABLE keep (v TEXT); CREATE TABLE gone (v TEXT)");
  db.prepare("INSERT INTO keep VALUES (?)").run("still here");
  const insert = db.prepare("INSERT INTO gone VALUES (?)");
  db.exec("BEGIN");
  for (let i = 0; i < 4000; i++) insert.run(`${VALUE}-${i}-${"x".repeat(200)}`);
  db.exec("COMMIT");
  db.exec("DROP TABLE gone; PRAGMA wal_checkpoint(TRUNCATE)");
  return { db, file, dir };
}

const holds = (file: string): boolean => readFileSync(file).includes(VALUE);

test("the values of a dropped table are no longer in the file, which does not grow, and the rest is kept", async () => {
  const { db, file, dir } = dirty();
  try {
    assert.ok(holds(file), "a plain drop leaves the values readable: otherwise this test proves nothing");
    const size = statSync(file).size;
    let turns = 0;
    await wipeAll(db, async () => void turns++);
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    assert.equal(holds(file), false, "no dropped value is left");
    assert.ok(statSync(file).size <= size + 4 * 4096, "the unused space is reused, not added to");
    assert.ok(turns > 3, "the work is given back between steps");
    assert.equal((db.prepare("SELECT v FROM keep").get() as { v: string }).v, "still here");
    assert.equal(db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'sc_wipe'").get(), undefined);
    assert.equal((db.prepare("PRAGMA secure_delete").get() as { secure_delete: number }).secure_delete, 2);
    assert.equal((db.prepare("PRAGMA integrity_check").get() as { integrity_check: string }).integrity_check, "ok");
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a wipe that was stopped half way is finished by the next one", async () => {
  const { db, file, dir } = dirty();
  try {
    let n = 0;
    await assert.rejects(wipeAll(db, async () => void assert.ok(++n < 3, "stop")), /stop/);
    await wipeAll(db, async () => {});
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    assert.equal(holds(file), false);
    assert.equal(db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'sc_wipe'").get(), undefined);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
