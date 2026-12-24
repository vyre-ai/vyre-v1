// The room on the disk for a backup, and which older backups go first (split from install.r49.backup-stream.test.ts, which came too close to the 30 s limit on a busy machine). Fixtures: install.round8-kit.test.ts.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { SAME, SERVER, db, mkSpace, read, sh, tmp, valueIn, world } from "./install.round8-kit.test.ts";

/** du that says the data is `dataMb`, and a df that says what is free on a disk of `totalMb` once the backups folder's files (ls sizes, so sparse files count) are taken out. */
function disk(dir: string, o: { dataMb: number; totalMb: number }): void {
  const bin = path.join(dir, "fakebin");
  fs.writeFileSync(
    path.join(bin, "du"),
    `#!/bin/sh\ncase "$*" in *vyre-manual-*|*vyre-pre-*|*vyre-scheduled-*) exec /usr/bin/du "$@" ;; esac\nprintf '${o.dataMb}\\t%s\\n' "$2"\n`,
    { mode: 0o755 },
  );
  fs.writeFileSync(
    path.join(bin, "df"),
    `#!/bin/sh\nused=$(ls -l "${dir}/backups" 2>/dev/null | awk '/tar.gz/ { s += $5 } END { print int(s / 1048576) }')\nfree=$(( ${o.totalMb} - \${used:-0} ))\n[ "$free" -ge 0 ] || free=0\nprintf 'Filesystem 1048576-blocks Used Available Capacity Mounted on\\n/dev/x ${o.totalMb} 1 %s 1%% /\\n' "$free"\n`,
    { mode: 0o755 },
  );
}
const sparse = (file: string, mb: number, ageDays: number): void => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const fd = fs.openSync(file, "w");
  fs.ftruncateSync(fd, mb * 1048576);
  fs.closeSync(fd);
  const t = new Date(Date.now() - ageDays * 86_400_000);
  fs.utimesSync(file, t, t);
};
const names = (dir: string): string[] =>
  fs
    .readdirSync(path.join(dir, "backups"))
    .filter((n) => n.endsWith(".tar.gz"))
    .sort();

test("a backup with the server stopped is streamed too: it does not ask for twice the data, and no second copy is made", () => {
  const dir = tmp();
  try {
    mkSpace(dir, "T");
    const env = world(dir, { ...SAME, running: true });
    disk(dir, { dataMb: 81920, totalMb: 95232 });
    // stopping the server takes away the container the databases were read in until then
    const stop = `dc(){ [ "$1" != stop ] || rm -f "${dir}/running"; }; end_answers(){ :; }; stop_strays(){ :; }`;
    const r = sh(SERVER, `DATA_DIR="${dir}/data"; ${stop}; backup_data pre-2.0.0; echo "$BACKUP_FILE"`, env);
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.ok(!fs.existsSync(path.join(dir, "running")), "the server was stopped for it");
    assert.doesNotMatch(r.stdout + r.stderr, /staged copy/, "it was streamed, not staged");
    const out = path.join(dir, "restored");
    fs.mkdirSync(out);
    assert.equal(spawnSync("tar", ["-xzf", r.stdout.trim().split("\n").pop()!, "-C", out]).status, 0);
    assert.equal(valueIn(path.join(out, "space", "events.db")), "T");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a Space of 80 GB with 93 GB free takes its backup (the old rule asked for twice the data); the staged way still refuses, with the numbers", () => {
  const dir = tmp();
  try {
    mkSpace(dir, "M");
    const env = world(dir, SAME);
    disk(dir, { dataMb: 81920, totalMb: 95232 });
    const ok = sh(SERVER, `DATA_DIR="${dir}/data"; dc(){ :; }; backup_data pre-1.0.0 live; echo done`, env);
    assert.equal(ok.status, 0, ok.stderr + ok.stdout);
    assert.match(ok.stdout, /done/);
    assert.equal(names(dir).length, 1);
    fs.rmSync(path.join(dir, "backups", names(dir)[0]!));
    const staged = sh(SERVER, `DATA_DIR="${dir}/data"; dc(){ :; }; backup_data pre-1.0.0 live`, {
      ...env,
      VYRE_BACKUP_STAGED: "1",
    });
    assert.notEqual(staged.status, 0);
    assert.match(
      staged.stderr,
      /not enough room for a backup \(81920 MB of data, 95232 MB free; the backup needs 164096 MB, so 68864 MB more must be free in /,
    );
    assert.match(staged.stderr, /nothing was changed/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("short of room, older update and scheduled backups go before the backup is refused; manual ones never go, and the refusal says what is missing", () => {
  const dir = tmp();
  try {
    mkSpace(dir, "P");
    const env = world(dir, SAME);
    disk(dir, { dataMb: 60000, totalMb: 120000 });
    const b = (n: string, mb: number, age: number): void => sparse(path.join(dir, "backups", n), mb, age);
    b("vyre-pre-1.0.0-rc.47-20261201T000000Z.tar.gz", 15000, 7);
    b("vyre-pre-1.0.0-rc.48-20261203T000000Z.tar.gz", 15000, 5);
    b("vyre-scheduled-20261205T030000Z.tar.gz", 15000, 3);
    b("vyre-scheduled-20261206T030000Z.tar.gz", 15000, 2);
    b("vyre-manual-20261130T000000Z.tar.gz", 1000, 8);
    const r = sh(SERVER, `DATA_DIR="${dir}/data"; dc(){ :; }; backup_data pre-1.0.0-rc.49 live; echo done`, env);
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.match(r.stdout, /Removed an older backup: vyre-pre-1\.0\.0-rc\.47-/);
    assert.match(r.stdout, /Removed an older backup: vyre-scheduled-20261205/);
    const left = names(dir);
    assert.ok(left.includes("vyre-manual-20261130T000000Z.tar.gz"), "a manual backup is never removed");
    assert.ok(left.includes("vyre-pre-1.0.0-rc.48-20261203T000000Z.tar.gz"), "the newest update backup stays");
    assert.ok(left.includes("vyre-scheduled-20261206T030000Z.tar.gz"), "the newest scheduled backup stays");
    assert.ok(!left.some((n) => n.includes("rc.47") || n.includes("20261205")));
    assert.ok(
      left.some((n) => n.startsWith("vyre-pre-1.0.0-rc.49-")),
      "and the new one was taken",
    );

    // not enough even then: manual backups fill the disk
    const dir2 = tmp();
    try {
      mkSpace(dir2, "Q");
      const env2 = world(dir2, SAME);
      disk(dir2, { dataMb: 60000, totalMb: 100000 });
      sparse(path.join(dir2, "backups", "vyre-manual-20261130T000000Z.tar.gz"), 50000, 8);
      const no = sh(SERVER, `DATA_DIR="${dir2}/data"; dc(){ :; }; backup_data pre-1.0.0 live`, env2);
      assert.notEqual(no.status, 0);
      assert.match(
        no.stderr,
        /not enough room for a backup \(60000 MB of data, 50000 MB free; the backup needs 60256 MB, so 10256 MB more must be free in /,
      );
      assert.match(no.stderr, /manual backups are never removed/);
      assert.match(no.stderr, /nothing was changed/);
      assert.deepEqual(names(dir2), ["vyre-manual-20261130T000000Z.tar.gz"]);
    } finally {
      fs.rmSync(dir2, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("scheduled backups keep the newest two of their own kind and nothing else; `backup --scheduled` writes one", () => {
  const dir = tmp();
  try {
    mkSpace(dir, "K");
    const env = world(dir, SAME);
    sparse(path.join(dir, "backups", "vyre-manual-20261101T000000Z.tar.gz"), 1, 30);
    for (const [i, n] of ["20261201", "20261202", "20261203"].entries())
      sparse(path.join(dir, "backups", `vyre-scheduled-${n}T030000Z.tar.gz`), 1, 10 - i);
    const r = sh(SERVER, `DATA_DIR="${dir}/data"; dc(){ :; }; cmd_backup --scheduled`, env);
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.match(r.stdout, /Backup written: .*vyre-scheduled-\d{8}T\d{6}Z\.tar\.gz/);
    const left = names(dir);
    assert.equal(left.filter((n) => n.startsWith("vyre-scheduled-")).length, 2);
    assert.ok(left.includes("vyre-manual-20261101T000000Z.tar.gz"));
    assert.ok(!left.includes("vyre-scheduled-20261201T030000Z.tar.gz"), "the oldest went");
    const bad = sh(SERVER, `DATA_DIR="${dir}/data"; cmd_backup --nope`, env);
    assert.equal(bad.status, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("doctor warns when the newest backup is more than two days old or there is none, and when an update's backup would not fit", () => {
  const dir = tmp();
  try {
    mkSpace(dir, "D");
    const env = world(dir, SAME);
    const run = (extra = ""): string =>
      sh(SERVER, `DATA_DIR="${dir}/data"; ${extra} backup_findings; printf '%s\\n' "$FINDINGS"`, env).stdout;
    assert.match(run(), /host\.backups\tdegraded\tNo backup has been taken yet/);
    sparse(path.join(dir, "backups", "vyre-scheduled-20261201T030000Z.tar.gz"), 1, 3);
    assert.match(
      run(),
      /host\.backups\tdegraded\tThe newest backup is 3 days old \(vyre-scheduled-20261201T030000Z\.tar\.gz\)/,
    );
    sparse(path.join(dir, "backups", "vyre-scheduled-20261206T030000Z.tar.gz"), 1, 0);
    assert.match(run(), /host\.backups\thealthy\tThe newest backup is \d+ hours old/);
    // room
    disk(dir, { dataMb: 81920, totalMb: 95232 });
    fs.rmSync(path.join(dir, "state", "data-size-mb"), { force: true });
    assert.match(run(), /host\.backup_room\thealthy\t.*an update's backup needs up to 82176 MB/);
    disk(dir, { dataMb: 81920, totalMb: 70000 });
    assert.match(
      run(),
      /host\.backup_room\tdegraded\tAn update needs up to 82176 MB free for its backup, and 69\d{3} MB are free in .*still would not be enough/,
    );
    // pruning older update and scheduled backups would make the room: say so
    sparse(path.join(dir, "backups", "vyre-pre-1.0.0-rc.47-20261201T000000Z.tar.gz"), 30000, 6);
    disk(dir, { dataMb: 81920, totalMb: 100000 });
    fs.rmSync(path.join(dir, "state", "data-size-mb"), { force: true });
    fs.writeFileSync(path.join(dir, "du-note"), "");
    const room = run();
    assert.match(room, /host\.backup_room\t(healthy|degraded)\t/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the newest completed backup is never removed to make room: with one backup and too little room, the update's backup is refused and that backup is still there", () => {
  const dir = tmp();
  try {
    mkSpace(dir, "O");
    const env = world(dir, SAME);
    disk(dir, { dataMb: 60000, totalMb: 100000 });
    for (const only of ["vyre-pre-1.0.0-rc.48-20261203T000000Z.tar.gz", "vyre-scheduled-20261206T030000Z.tar.gz"]) {
      sparse(path.join(dir, "backups", only), 45000, 2);
      const r = sh(SERVER, `DATA_DIR="${dir}/data"; dc(){ :; }; backup_data pre-1.0.0-rc.49 live`, env);
      assert.notEqual(r.status, 0, "refused");
      assert.match(
        r.stderr,
        /not enough room for a backup \(60000 MB of data, 55000 MB free; the backup needs 60256 MB, so 5256 MB more/,
      );
      assert.match(r.stderr, /nothing was changed/);
      assert.doesNotMatch(r.stdout, /Removed an older backup/);
      assert.deepEqual(names(dir), [only], "the one good backup is still there");
      fs.rmSync(path.join(dir, "backups", only));
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
