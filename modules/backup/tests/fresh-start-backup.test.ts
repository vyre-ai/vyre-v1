// The backup a fresh start stands on when the Space is too big for Vyre's own: one the server's command made in the last 2 hours, whole, with the Space in it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import type { VyreErr } from "../../../packages/contracts/src/errors.ts";
import { NOW, world } from "../fixtures/world.ts";
import { configureBackup, handlers } from "../handlers/index.ts";
import { FRESH_MS, freshStartBackup, freshStartLook } from "../handlers/fresh-start.ts";
import { holdsSpace } from "../handlers/host-archive.ts";
import { dirTarget } from "../handlers/run.ts";

const named = (at: number, kind = "manual"): string =>
  `vyre-${kind}-${new Date(at).toISOString().replace(/[:-]|\.\d{3}/g, "")}.tar.gz`;

/** a folder of a Space as the server's command packs it, made with the machine's own tar */
function archive(dir: string, file: string, o: { without?: string; long?: boolean; format?: string } = {}): void {
  const src = mkdtempSync(join(dir, "src-"));
  mkdirSync(join(src, "space", "blobs"), { recursive: true });
  mkdirSync(join(src, "caddy"));
  for (const n of ["events.db", "modules.db"]) {
    if (n === o.without) continue;
    const db = new DatabaseSync(join(src, "space", n));
    db.exec("CREATE TABLE t (a); INSERT INTO t VALUES (randomblob(200000))");
    db.close();
  }
  if (o.long) writeFileSync(join(src, "space", "blobs", "é".repeat(100)), "x".repeat(700));
  execFileSync("tar", [...(o.format ? [`--format=${o.format}`] : []), "-czf", file, "-C", src, "space", "caddy"]);
  rmSync(src, { recursive: true, force: true });
}

async function big(fn: (w: ReturnType<typeof world>, dir: string) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "vyre-fresh-backup-"));
  const w = world();
  w.space.tooBig = true;
  w.space.snapshot = () => Promise.reject(new Error("a big Space was read into memory"));
  configureBackup({ ...w.drivers, defaultTarget: { kind: "local", path: dir }, openTarget: async (c) => dirTarget(c.path ?? "") });
  try {
    await fn(w, dir);
  } finally {
    configureBackup(null);
    rmSync(dir, { recursive: true, force: true });
  }
}
const refused = async (p: Promise<unknown>): Promise<string> => {
  const e = await p.then(() => assert.fail("it was taken"), (x: unknown) => x as VyreErr);
  assert.equal(e.error?.code, "validation.precondition_failed", String(e));
  return e.error.message;
};

test("a fresh backup of the server's command is taken, and the owner sees when it was made", () =>
  big(async (w, dir) => {
    const at = NOW - (NOW % 1000) - 60_000;
    archive(dir, join(dir, named(at)));
    assert.deepEqual(await freshStartLook(w.ctx), { ready: true, at });
    assert.match((await freshStartBackup(w.ctx)).backupId, /^bkp_host_vyre_manual_/);
  }));

test("an old one, one from the future, one the server clears away by itself, or none: refused in one plain line", () =>
  big(async (w, dir) => {
    const line = /^There is no backup from the last 2 hours, so nothing was deleted\. Run "vyre-server backup"/;
    assert.match(await refused(freshStartBackup(w.ctx)), line);
    // the files are new on the disk: what counts is when the backup was begun
    archive(dir, join(dir, named(NOW - FRESH_MS - 1000)));
    archive(dir, join(dir, named(NOW + 60_000)));
    archive(dir, join(dir, named(NOW - 60_000, "scheduled")));
    assert.match(await refused(freshStartBackup(w.ctx)), line);
    assert.deepEqual(await freshStartLook(w.ctx), { ready: false });
  }));

test("a file that is cut short, changed, or holds no Space is refused; a whole one beside it is taken", () =>
  big(async (w, dir) => {
    const file = join(dir, named(NOW - 60_000));
    archive(dir, file);
    const whole = readFileSync(file);
    const changed = Buffer.from(whole);
    changed[changed.length >> 1]! ^= 0xff;
    archive(dir, join(dir, "x.tar.gz"), { without: "modules.db" });
    for (const bad of [whole.subarray(0, whole.length - 2000), changed, Buffer.alloc(0), gzipSync("no tar"), gzipSync(Buffer.alloc(1024)), readFileSync(join(dir, "x.tar.gz"))]) {
      writeFileSync(file, bad);
      assert.match(await refused(freshStartBackup(w.ctx)), /^The backup on the server is damaged, so nothing was deleted/);
    }
    archive(dir, join(dir, named(NOW - 120_000)));
    assert.match((await freshStartBackup(w.ctx)).backupId, /^bkp_host_/);
  }));

test("a backup folder that can not be read is named as the reason, not a missing backup", () =>
  big(async (w, dir) => {
    writeFileSync(join(dir, "file"), "x");
    configureBackup({ ...w.drivers, defaultTarget: { kind: "local", path: join(dir, "file") }, openTarget: async (c) => dirTarget(c.path ?? "") });
    assert.match(await refused(freshStartBackup(w.ctx)), /^Vyre can not read the folder with the server's backups, so nothing was deleted/);
    assert.deepEqual(await freshStartLook(w.ctx), { ready: false });
  }));

test("a small Space without one still gets Vyre's own backup", () =>
  big(async (w) => {
    w.space.tooBig = false;
    assert.deepEqual(await freshStartLook(w.ctx), { ready: true });
    assert.match(await refused(freshStartBackup(w.ctx)), /did not work/); // it was tried: this Space's snapshot throws
  }));

test("long names in every form tar writes them are read over", async () => {
  const dir = mkdtempSync(join(tmpdir(), "vyre-tar-"));
  try {
    for (const format of ["gnu", "pax"]) {
      archive(dir, join(dir, "a.tar.gz"), { long: true, format });
      assert.equal(await holdsSpace(join(dir, "a.tar.gz")), true, format);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Back up now refuses a Space that is too big and names the server's command; the nightly one is written down as failed", () =>
  big(async (w) => {
    const run = handlers["backup.run"];
    assert.match(await refused(run(w.ctx, {})), /^This Space is too big for a backup from here\. Run "vyre-server backup"/);
    w.space.tooBig = false;
    await handlers["backup.config_set"](w.ctx, { target: { kind: "local", path: mkdtempSync(join(tmpdir(), "vyre-nightly-")) }, schedule: "0 3 * * *", enabled: true } as never);
    w.space.tooBig = true;
    w.setNow(NOW + 2 * 86_400_000);
    await run(w.ctx, {});
    const failed = w.events.find((e) => e.name === "backup.failed");
    assert.match((failed?.payload as { reason: string }).reason, /too big/);
    assert.ok(w.scheduled.length >= 2, "the next night is still planned");
  }));
