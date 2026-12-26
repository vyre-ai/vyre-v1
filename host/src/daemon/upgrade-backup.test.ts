import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { DATA_FORMAT, UpgradeBackupError, backupBeforeUpgrade, listPreUpgradeCopies, madeAt, markCleanStop, markDataFormat, markOpening, prunePreUpgradeCopies, readDataFormat, removeAllPreUpgradeCopies, removePreUpgradeCopy } from "./upgrade-backup.ts";

const T0 = 1_760_000_000_000;
const folder = (files: Record<string, string> = {}): string => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-upgrade-"));
  for (const [n, body] of Object.entries(files)) fs.writeFileSync(path.join(root, n), body);
  return root;
};
const old = (): string => folder({ "modules.db": "m".repeat(1000), "modules.db-wal": "w".repeat(50), "events.db": "e".repeat(500), "seal.key": "k", "blob.bin": "not a database" });

test("a folder with no Space in it needs no copy, and one that is already current needs none", () => {
  const fresh = folder();
  assert.deepEqual(backupBeforeUpgrade(fresh, T0), { from: 0, to: DATA_FORMAT, made: false, why: "a new data folder, nothing to keep" });
  const current = old();
  markDataFormat(current, T0);
  assert.equal(backupBeforeUpgrade(current, T0).made, false);
});

test("a 1.x folder (no mark, a Space inside) is copied before it is opened: databases, logs and keys, never the blob files", () => {
  const root = old();
  assert.equal(readDataFormat(root), 1);
  const r = backupBeforeUpgrade(root, T0);
  assert.equal(r.made, true);
  assert.equal(r.files, 4);
  const names = fs.readdirSync(r.dir!).sort();
  assert.deepEqual(names, ["RESTORE.txt", "events.db", "modules.db", "modules.db-wal", "seal.key"]);
  assert.equal(fs.readFileSync(path.join(r.dir!, "modules.db"), "utf8"), "m".repeat(1000));
  assert.equal(fs.statSync(path.join(r.dir!, "seal.key")).mode & 0o077, 0, "a key file is readable by its owner only");
  assert.ok(fs.readFileSync(path.join(r.dir!, "RESTORE.txt"), "utf8").includes("older release"));
});

test("a start that failed after the copy is tried again from the first copy, and no second copy of half-moved data is made", () => {
  const root = old();
  const first = backupBeforeUpgrade(root, T0);
  fs.writeFileSync(path.join(root, "modules.db"), "half moved");
  const again = backupBeforeUpgrade(root, T0 + 60_000);
  assert.equal(again.made, false);
  assert.equal(again.dir, first.dir);
  assert.equal(fs.readFileSync(path.join(first.dir!, "modules.db"), "utf8"), "m".repeat(1000));
  assert.equal(fs.readdirSync(path.join(root, "backups")).length, 1);
});

test("a copy the power cut off half way is removed by the next start: it would keep the room of a whole Space, and the keys in it, for good", () => {
  const root = old();
  const cut = path.join(root, "backups", "pre-upgrade-format-1-to-2-20261223-194706.partial");
  fs.mkdirSync(cut, { recursive: true });
  fs.writeFileSync(path.join(cut, "events.db"), "half a cop");
  const r = backupBeforeUpgrade(root, T0);
  assert.equal(r.made, true);
  assert.deepEqual(fs.readdirSync(path.join(root, "backups")), [path.basename(r.dir!)]);
});

test("the copy gets its good name only when all of it is on the disk itself, and nothing goes on before that name is too: a power cut would leave an empty copy that the next start trusts", (t) => {
  const root = old();
  const open = new Map<number, string>();
  const order: string[] = [];
  const realOpen = fs.openSync;
  const realRename = fs.renameSync;
  t.mock.method(fs, "openSync", (p: string, flags: string) => {
    const fd = realOpen(p, flags);
    open.set(fd, path.relative(root, p).replace(/pre-upgrade[^/]*[.]partial/, "copy"));
    return fd;
  });
  t.mock.method(fs, "fsyncSync", (fd: number) => void order.push(open.get(fd) ?? "?"));
  t.mock.method(fs, "renameSync", (a: string, b: string) => {
    order.push("named");
    realRename(a, b);
  });
  assert.equal(backupBeforeUpgrade(root, T0).made, true);
  const at = order.indexOf("named");
  assert.deepEqual(order.slice(0, at).sort(), ["backups/copy", ...["RESTORE.txt", "events.db", "modules.db", "modules.db-wal", "seal.key"].map((n) => `backups/copy/${n}`)]);
  assert.equal(order[at - 1], "backups/copy", "the folder after its files");
  assert.deepEqual(order.slice(at + 1), ["backups", ""]);
});

test("the mark moves forward after a clean start and never backwards", () => {
  const root = old();
  markDataFormat(root, T0);
  assert.equal(readDataFormat(root), DATA_FORMAT);
  markDataFormat(root, T0 + 1, 1);
  assert.equal(readDataFormat(root), DATA_FORMAT);
});

test("when the copy cannot be made the start stops with a plain sentence and the data is untouched", () => {
  const root = old();
  fs.writeFileSync(path.join(root, "backups"), "a file where the folder should be");
  assert.throws(() => backupBeforeUpgrade(root, T0), (e: unknown) => e instanceof UpgradeBackupError && /Nothing was changed/.test(e.message));
  assert.equal(fs.readFileSync(path.join(root, "modules.db"), "utf8"), "m".repeat(1000));
  assert.equal(readDataFormat(root), 1);
});

// ---- a rollback without the restore, and the copy as something that can be seen and goes away

const withHead = (root: string, head: number): void => {
  const db = new DatabaseSync(path.join(root, "events.db"));
  db.exec("CREATE TABLE IF NOT EXISTS log_meta (key TEXT PRIMARY KEY, value TEXT)");
  db.prepare("INSERT OR REPLACE INTO log_meta (key, value) VALUES ('head_seq', ?)").run(String(head));
  db.close();
};
const realFolder = (): string => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-upgrade-"));
  fs.writeFileSync(path.join(root, "modules.db"), "m".repeat(100));
  withHead(root, 10);
  return root;
};

test("a rollback without the restore: an older release wrote to the folder after this one stopped, so the next upgrade copies it afresh", () => {
  const root = realFolder();
  const first = backupBeforeUpgrade(root, T0);
  markDataFormat(root, T0);
  markCleanStop(root, T0 + 1);
  assert.equal(readDataFormat(root), DATA_FORMAT, "nobody wrote since: still format 2");
  assert.equal(backupBeforeUpgrade(root, T0 + 2).made, false);
  withHead(root, 25);
  assert.equal(readDataFormat(root), 1, "the log is longer than this release left it");
  const again = backupBeforeUpgrade(root, T0 + 3600_000);
  assert.equal(again.made, true);
  assert.notEqual(again.dir, first.dir);
  assert.equal(listPreUpgradeCopies(root).length, 2);
});

test("a log that grew while this release was running, or that it did not stop cleanly, is never taken for a rollback", () => {
  const root = realFolder();
  backupBeforeUpgrade(root, T0);
  markDataFormat(root, T0);
  withHead(root, 99);
  assert.equal(readDataFormat(root), DATA_FORMAT);
});

test("the copy is listed with its size, can be removed by name only, and a name that is not a copy is refused", () => {
  const root = old();
  const r = backupBeforeUpgrade(root, T0);
  const rows = listPreUpgradeCopies(root);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.name, path.basename(r.dir!));
  assert.ok(rows[0]!.sizeBytes > 1500);
  assert.equal(removePreUpgradeCopy(root, "../modules.db"), false);
  assert.equal(removePreUpgradeCopy(root, "restored-" + rows[0]!.name), false);
  assert.equal(removePreUpgradeCopy(root, rows[0]!.name), true);
  assert.equal(listPreUpgradeCopies(root).length, 0);
});

test("a copy goes after 30 days, and sooner when someone was erased after it was made; a newer copy with no erase stays", () => {
  const root = old();
  const r = backupBeforeUpgrade(root, T0);
  const madeAt = listPreUpgradeCopies(root)[0]!.at;
  assert.deepEqual(prunePreUpgradeCopies(root, madeAt + 29 * 86_400_000, 0), []);
  assert.deepEqual(prunePreUpgradeCopies(root, madeAt + 1000, madeAt - 1), []);
  assert.deepEqual(prunePreUpgradeCopies(root, madeAt + 1000, madeAt + 500), [path.basename(r.dir!)], "someone was erased after the copy was made");
  const root2 = old();
  backupBeforeUpgrade(root2, T0);
  const at2 = listPreUpgradeCopies(root2)[0]!.at;
  assert.equal(prunePreUpgradeCopies(root2, at2 + 31 * 86_400_000, 0).length, 1);
});

test("when an erase starts every copy is removed at once, and a folder with none is left alone", async () => {
  const root = old();
  backupBeforeUpgrade(root, T0);
  markDataFormat(root, T0);
  assert.equal(listPreUpgradeCopies(root).length, 1);
  assert.equal((await removeAllPreUpgradeCopies(root)).length, 1);
  assert.equal(listPreUpgradeCopies(root).length, 0);
  assert.deepEqual(await removeAllPreUpgradeCopies(root), []);
  assert.equal(fs.readFileSync(path.join(root, "modules.db"), "utf8"), "m".repeat(1000), "the live data is not touched");
});

test("the 30 days count from the stamp in the folder's name, not from when the folder was last touched", () => {
  const root = old();
  const r = backupBeforeUpgrade(root, T0);
  fs.utimesSync(r.dir!, new Date(), new Date());
  const row = listPreUpgradeCopies(root)[0]!;
  assert.equal(row.at, Math.floor(T0 / 1000) * 1000, "the time in the name");
  assert.equal(madeAt("pre-upgrade-format-1-to-2-20251009-122640"), Date.UTC(2025, 9, 9, 12, 26, 40));
  assert.equal(madeAt("no-stamp"), null);
  assert.equal(prunePreUpgradeCopies(root, T0 + 31 * 86_400_000, 0).length, 1, "31 days after the stamp it goes though the folder was touched today");
});

test("RESTORE.txt tells the person to delete the copy folder after restoring from it, so no second copy of the data and keys stays", () => {
  const root = old();
  const r = backupBeforeUpgrade(root, T0);
  const text = fs.readFileSync(path.join(r.dir!, "RESTORE.txt"), "utf8");
  assert.match(text, /delete this whole folder/);
  assert.match(text, /delete the file named data-format/);
  assert.doesNotMatch(text, /rename/);
});

// one start of a server, as daemon.ts does it: the copy, the mark that it is open, what it writes to the log, and how it ends
const start = (root: string, at: number, head: number, end: "clean" | "failed" | "killed"): ReturnType<typeof backupBeforeUpgrade> => {
  const r = backupBeforeUpgrade(root, at);
  markOpening(root, at);
  withHead(root, head);
  if (end === "clean") markDataFormat(root, at);
  if (end !== "killed") markCleanStop(root, at);
  return r;
};

test("a start that writes to the log and then fails, or is killed, is not taken for an older release: no try makes a copy (Larkin, 26 Dec 2026)", () => {
  for (const end of ["failed", "killed"] as const) {
    const root = realFolder();
    start(root, T0, 20, "clean");
    for (let n = 1; n <= 4; n++) {
      const r = start(root, T0 + n * 3600_000, 20 + n, end);
      assert.equal(r.from, DATA_FORMAT, `${end}, try ${n}`);
      assert.equal(r.made, false, `${end}, try ${n}`);
    }
    assert.equal(listPreUpgradeCopies(root).length, 1, "only the copy of the upgrade itself");
  }
});

test("after a rollback the new upgrade makes one copy, and every failed try after it uses that one", () => {
  for (const end of ["failed", "killed"] as const) {
    const root = realFolder();
    start(root, T0, 20, "clean");
    withHead(root, 30); // the older release wrote
    const first = start(root, T0 + 3600_000, 31, end);
    assert.equal(first.made, true);
    for (let n = 2; n <= 4; n++) {
      const r = start(root, T0 + n * 3600_000, 30 + n, end);
      assert.equal(r.from, 1, "still an upgrade that has not finished");
      assert.equal(r.made, false, `${end}, try ${n}`);
      assert.equal(r.dir, first.dir);
    }
    assert.equal(listPreUpgradeCopies(root).length, 2);
    start(root, T0 + 9 * 3600_000, 40, "clean");
    assert.equal(readDataFormat(root), DATA_FORMAT);
  }
});

test("an older release that writes after a failed start is still seen, and its work gets a copy of its own", () => {
  const root = realFolder();
  start(root, T0, 20, "clean");
  start(root, T0 + 3600_000, 21, "failed");
  withHead(root, 30);
  const again = start(root, T0 + 2 * 3600_000, 31, "failed");
  assert.equal(again.made, true);
  withHead(root, 40); // back to the older release once more, after the upgrade failed
  assert.equal(start(root, T0 + 3 * 3600_000, 41, "failed").made, true);
});

test("a log that can not be read at the stop leaves no length behind that the next start would take for a rollback", () => {
  const root = realFolder();
  start(root, T0, 20, "clean");
  markOpening(root, T0 + 1);
  fs.renameSync(path.join(root, "events.db"), path.join(root, "aside"));
  fs.writeFileSync(path.join(root, "events.db"), "not a database");
  markCleanStop(root, T0 + 2);
  fs.renameSync(path.join(root, "aside"), path.join(root, "events.db"));
  assert.equal(readDataFormat(root), DATA_FORMAT);
});
