// truncateWalAsync (lib/wal.ts): a truncating checkpoint that meets another connection's read answers busy and truncates nothing; it is asked again, with the loop free in between, until it did.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { truncateWalAsync } from "./wal.ts";

function pair(): { a: DatabaseSync; b: DatabaseSync; wal: string; done(): void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-wal-"));
  const file = path.join(dir, "w.db");
  const a = new DatabaseSync(file);
  a.exec("PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0; CREATE TABLE t (v TEXT)");
  const b = new DatabaseSync(file);
  return {
    a,
    b,
    wal: `${file}-wal`,
    done() {
      a.close();
      b.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test("a truncate that meets a reader is asked again until the reader is gone, and the log is then empty; with the reader still there it gives up and says so", async () => {
  const w = pair();
  try {
    for (let i = 0; i < 50; i++) w.a.prepare("INSERT INTO t VALUES (?)").run("zqwal".repeat(200));
    w.b.exec("BEGIN");
    w.b.prepare("SELECT count(*) FROM t").get(); // a read snapshot older than the log's end blocks the truncate
    w.a.prepare("INSERT INTO t VALUES (?)").run("later");
    assert.equal(await truncateWalAsync({ prepare: (s) => w.a.prepare(s) }, 5), false, "still blocked: not truncated");
    assert.ok(fs.statSync(w.wal).size > 0, "the log still holds its frames");
    setTimeout(() => w.b.exec("COMMIT"), 60);
    assert.equal(await truncateWalAsync({ prepare: (s) => w.a.prepare(s) }), true, "asked again until it did");
    assert.equal(fs.statSync(w.wal).size, 0, "and the log is empty");
  } finally {
    w.done();
  }
});

test("the loop is free while it waits", async () => {
  const w = pair();
  try {
    w.a.prepare("INSERT INTO t VALUES (?)").run("x");
    w.b.exec("BEGIN");
    w.b.prepare("SELECT count(*) FROM t").get();
    w.a.prepare("INSERT INTO t VALUES (?)").run("y");
    let ticks = 0;
    const watch = setInterval(() => ticks++, 5);
    setTimeout(() => w.b.exec("COMMIT"), 120);
    await truncateWalAsync({ prepare: (s) => w.a.prepare(s) });
    clearInterval(watch);
    assert.ok(ticks >= 5, `a timer ran ${ticks} times while it waited`);
  } finally {
    w.done();
  }
});
