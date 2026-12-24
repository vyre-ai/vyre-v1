// The first start of a release with a newer data format copies every database aside before it changes anything (host/src/daemon/upgrade-backup.ts). Is there no room for that copy, the update says so while the old
// server still runs, not after it was stopped.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DATA_FORMAT } from "../../../host/src/daemon/upgrade-backup.ts";
import { SERVER, sh, read, releases, runUpdate, SAME, tmp, updateWorld, withFetchStub, world } from "./install.round8-kit.test.ts";

/** A disk with `before` MB free, and `after` MB once the backup of this update is on it. */
function disk(dir: string, before: number, after: number): void {
  fs.writeFileSync(
    path.join(dir, "fakebin", "df"),
    `#!/bin/sh\nfree=${before}; for f in "${dir}"/backups/vyre-pre-1.1.0-*.tar.gz; do [ ! -f "$f" ] || free=${after}; done\nprintf "Filesystem 1M-blocks Used Available Capacity Mounted\\n/dev/disk 100000 1 $free 1%% /\\n"\n`,
    { mode: 0o755 },
  );
}
function update(o: { before: number; after: number; old?: (text: string) => string; prepare?: (dir: string) => void }) {
  const dir = tmp();
  try {
    const text = read(SERVER);
    const env = updateWorld(dir, world(dir, { running: true, ...SAME }));
    // 1.0.1 knows no data format
    const old = (o.old ?? ((t: string) => t.replace(/^DATA_FORMAT=.*\n/m, "")))(text);
    releases(dir, { old: withFetchStub(old), new: text });
    disk(dir, o.before, o.after);
    o.prepare?.(dir);
    const r = runUpdate(dir, env);
    return {
      ...r,
      current: fs.readlinkSync(path.join(dir, "current")),
      running: fs.existsSync(path.join(dir, "running")),
      backups: fs.existsSync(path.join(dir, "backups")) ? fs.readdirSync(path.join(dir, "backups")).filter((n) => n.startsWith("vyre-pre-")) : [],
      pending: fs.existsSync(path.join(dir, "state", "update.pending")),
    };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("the script and the server name the same data format", () => {
  assert.equal(read(SERVER).match(/^DATA_FORMAT=(\d+)$/m)?.[1], String(DATA_FORMAT));
});

test("room for the backup but not for the second copy: the update stops before the server does, keeps the old version and leaves no backup behind", () => {
  const r = update({ before: 5000, after: 900 });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /not enough room .* 900 MB free.* \d+ MB more must be free.*nothing was changed/i);
  assert.deepEqual([r.current, r.running, r.pending], ["releases/1.0.0", true, false], r.stdout + r.stderr);
  assert.deepEqual(r.backups, [], "a backup of data that never changed would fill the disk further, night after night");
});

test("no room for the second copy alone: it is said before the long backup is made", () => {
  const r = update({ before: 1000, after: 1000 });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /not enough room/);
  assert.doesNotMatch(r.stdout, /Backed up/);
  assert.deepEqual([r.current, r.running], ["releases/1.0.0", true]);
});

test("the running release already has this data format: no second copy is made, so no room is asked for it", () => {
  const r = update({ before: 5000, after: 1100, old: (t) => t });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.current, "releases/1.1.0");
});

test("less free than a server needs to count as healthy: refused before the server stops, also when no second copy is made", () => {
  const r = update({ before: 5000, after: 1000, old: (t) => t });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /needs 1024 MB free to start; 1000 MB free .* 24 MB more must be free/);
  assert.deepEqual([r.current, r.running, r.pending, r.backups], ["releases/1.0.0", true, false, []]);
});

test("the copy of an earlier try is still there and is used again: no room is asked for another", () => {
  const r = update({
    before: 5000,
    after: 1100,
    prepare: (dir) => fs.mkdirSync(path.join(dir, "data", "space", "backups", `pre-upgrade-format-1-to-${DATA_FORMAT}-20261201-000000`), { recursive: true }),
  });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.current, "releases/1.1.0");
});

test("a big company gets more time to start before the update gives up on the new version; a small one the three minutes it always had", () => {
  const dir = tmp();
  try {
    fs.mkdirSync(path.join(dir, "bin"));
    const waits = (mb: number, env: Record<string, string> = {}) => {
      fs.writeFileSync(path.join(dir, "bin", "du"), `#!/bin/sh\necho "${mb} total"\n`, { mode: 0o755 });
      const body = `PATH="${dir}/bin:$PATH"; slept=0; sleep() { slept=$((slept + $1)); }; check_quiet() { return 1; }; wait_healthy || true; echo "$slept"`;
      return Number(sh(SERVER, body, { VYRE_DIR: dir, TMPDIR: dir, ...env }).stdout);
    };
    assert.equal(waits(300), 180);
    assert.equal(waits(5000), 420);
    assert.equal(waits(5000, { VYRE_UP_WAIT: "30" }), 30, "a person who sets the time is obeyed");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
