// The backup from before the first try of an update stays until an update succeeds, also when the power went and the update never came to clean up. Fixtures: install.round8-kit.test.ts.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { SERVER, read, tmp, SAME, sh, world, db, mkSpace, releases } from "./install.round8-kit.test.ts";
import type { Out } from "./install.round8-kit.test.ts";

const backups = (dir: string): string[] => fs.readdirSync(path.join(dir, "backups")).filter((n) => n.endsWith(".tar.gz"));

test("the power goes four times in the middle of the same update: the backup from before the first try is still there, and an update that works lets it go", () => {
  const dir = tmp();
  try {
    mkSpace(dir, "BEFORE");
    releases(dir);
    const env = { ...world(dir, { running: true, ...SAME }), TMPDIR: dir };
    // `cut`: everything stops at once while the new version starts, as with a power cut: no trap, no way back
    const go = (cut: boolean): Out =>
      sh(
        SERVER,
        `DATA_DIR="${dir}/data"; fetch_release(){ REL_VERSION=1.1.0; }; unpack_release(){ :; }; dc(){ :; }; prune_images(){ :; }; server_said(){ :; }; wait_healthy(){ ${cut ? "kill -9 $$" : ":"}; }; trap cleanup EXIT; cmd_update --yes --version 1.1.0`,
        env,
      );
    const first = go(true);
    const kept = first.stdout.match(/Backed up to (\S+) while/)?.[1];
    assert.ok(kept, first.stdout + first.stderr);
    for (const n of [2, 3, 4]) {
      db(path.join(dir, "data/space/events.db"), `INSERT INTO t VALUES ('WRITTEN-BY-TRY-${n}')`);
      const again = go(true);
      assert.match(again.stdout, /Backed up to /, `try ${n}: ${again.stdout}${again.stderr}`);
      assert.ok(fs.existsSync(kept), `try ${n}: the backup from before the first try`);
    }
    assert.equal(backups(dir).length, 3, `the first and the newest two: ${backups(dir).join(" ")}`);
    const ok = go(false);
    assert.equal(ok.status, 0, ok.stderr + ok.stdout);
    assert.match(ok.stdout, /Updated to 1\.1\.0/);
    assert.equal(read(path.join(dir, "state/keep-backup")), "", "the hold ends");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a kept backup is not counted as room that can be made, and doctor and the refusal say so", () => {
  const dir = tmp();
  try {
    mkSpace(dir, "ROOM");
    const env = world(dir, SAME);
    fs.mkdirSync(path.join(dir, "backups"), { recursive: true });
    fs.mkdirSync(path.join(dir, "state"), { recursive: true });
    const file = (n: string, age: number): string => {
      const f = path.join(dir, "backups", n);
      fs.writeFileSync(f, Buffer.alloc(3 << 20, 1));
      fs.utimesSync(f, Date.now() / 1000 - age, Date.now() / 1000 - age);
      return f;
    };
    const kept = file("vyre-pre-1.1.0-20261201T000000Z.tar.gz", 900);
    const second = file("vyre-pre-1.1.0-20261202T000000Z.tar.gz", 600);
    const newest = file("vyre-pre-1.1.0-20261203T000000Z.tar.gz", 300);
    fs.writeFileSync(path.join(dir, "state/keep-backup"), `${kept}\n`);
    fs.writeFileSync(path.join(dir, "state/data-size-mb"), "10\n");
    // 1 MB short: only the middle one can go
    const df = (free: number): string => `df(){ printf 'h\\nx 0 0 ${free} 0 /\\n'; };`;
    const findings = (free: number): string =>
      sh(SERVER, `DATA_DIR="${dir}/data"; ${df(free)} backup_findings; printf '%s\\n' "$FINDINGS"`, env).stdout;
    assert.match(findings(264), /backup_room\tdegraded\t.*\(3 MB\) are removed first, which makes enough room/);
    assert.match(findings(262), /backup_room\tdegraded\t.*3 MB, are removed first and still would not be enough/);
    const no = sh(SERVER, `DATA_DIR="${dir}/data"; dc(){ :; }; ${df(1)} backup_data pre-1.1.0 live`, env);
    assert.notEqual(no.status, 0);
    assert.match(no.stderr, /not enough room for a backup/);
    assert.ok(no.stderr.includes(`${path.basename(kept)}, from before the first try of an update, is kept until an update succeeds`), no.stderr);
    assert.deepEqual([kept, second, newest].map((f) => fs.existsSync(f)), [true, false, true]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
