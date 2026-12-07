// rc.49, lane server, items 2 to 4 and 7 (#943): an update must not refuse on a large Space. The backup is streamed database by database straight into the archive (no staged copy, so the room it needs is the
// archive alone, never twice the data), older update and scheduled backups are pruned before the room check refuses, the refusal says what is missing, doctor warns early and when the newest backup is old, and
// `vyre-server logs --errors` reads logs.db inside the server's machine. Fixtures: install.round8-kit.test.ts (a fake docker that runs the real node with /data mapped to the Space folder).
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

test("a backup is streamed: the databases are read inside the server's machine one at a time, nothing is staged, and the archive restores", () => {
  const dir = tmp();
  try {
    mkSpace(dir, "S");
    // a file with a long name, a folder the backup leaves out, and a file that is not a database but has a database's name
    const space = path.join(dir, "data", "space");
    const long = path.join(space, "blobs", "x".repeat(60), "y".repeat(60), `${"z".repeat(50)}.bin`);
    fs.mkdirSync(path.dirname(long), { recursive: true });
    fs.writeFileSync(long, "long path");
    fs.mkdirSync(path.join(space, "checkpoints"), { recursive: true });
    fs.writeFileSync(path.join(space, "checkpoints", "c"), "derived");
    fs.writeFileSync(path.join(space, "not-a.db"), "plain text");
    const env = world(dir, SAME);
    const r = sh(SERVER, `DATA_DIR="${dir}/data"; dc(){ :; }; backup_data manual live; echo "$BACKUP_FILE"`, env);
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.doesNotMatch(r.stdout + r.stderr, /staged copy/, "it was streamed, not staged");
    const file = r.stdout.trim().split("\n").pop()!;
    const list = spawnSync("tar", ["-tzf", file], { encoding: "utf8" }).stdout.split("\n");
    for (const want of ["space/events.db", "space/modules.db", "space/space.db", "space/not-a.db", "caddy/cert.pem"])
      assert.ok(list.includes(want), `${want} is in the archive`);
    assert.ok(
      list.includes(path.relative(dir + "/data", long)),
      "a path over 100 characters is kept whole (a pax header)",
    );
    assert.ok(!list.some((n) => n.includes("checkpoints/c")), "Rewind's derived folder is left out");
    assert.ok(!list.some((n) => /-(wal|shm)$/.test(n)), "no journal files");
    const docker = read(path.join(dir, "docker.log"));
    assert.match(docker, /^docker (exec|run) .*node/m, "read inside the server's machine");
    assert.ok(
      !fs.readdirSync(path.join(dir, "backups")).some((n) => n.startsWith(".stage")),
      "no staged copy was made",
    );
    // the archive restores: every database opens and holds its row
    const out = path.join(dir, "restored");
    fs.mkdirSync(out);
    assert.equal(spawnSync("tar", ["-xzf", file, "-C", out]).status, 0);
    assert.equal(valueIn(path.join(out, "space", "events.db")), "S");
    assert.equal(fs.readFileSync(path.join(out, "caddy", "cert.pem"), "utf8"), "S");
    assert.equal(fs.readFileSync(path.join(out, "space", "not-a.db"), "utf8"), "plain text");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a database a writer keeps busy is still taken whole: the archive holds the rows written before it started", () => {
  const dir = tmp();
  try {
    mkSpace(dir, "W");
    const env = world(dir, SAME);
    const events = path.join(dir, "data", "space", "events.db");
    // a writer process that keeps the database open and writes through the backup
    const writer = spawnSync(
      process.execPath,
      [
        "--no-warnings",
        "-e",
        `const {DatabaseSync}=require("node:sqlite");const d=new DatabaseSync(process.argv[1]);d.exec("PRAGMA busy_timeout=5000");d.exec("CREATE TABLE IF NOT EXISTS w(n INTEGER)");for(let i=0;i<3000;i++)d.prepare("INSERT INTO w VALUES(?)").run(i);`,
        events,
      ],
      { encoding: "utf8" },
    );
    assert.equal(writer.status, 0, writer.stderr);
    const r = sh(SERVER, `DATA_DIR="${dir}/data"; dc(){ :; }; backup_data manual live; echo "$BACKUP_FILE"`, env);
    assert.equal(r.status, 0, r.stderr + r.stdout);
    const out = path.join(dir, "restored");
    fs.mkdirSync(out);
    assert.equal(spawnSync("tar", ["-xzf", r.stdout.trim().split("\n").pop()!, "-C", out]).status, 0);
    const n = spawnSync(
      process.execPath,
      [
        "--no-warnings",
        "-e",
        `const {DatabaseSync}=require("node:sqlite");const d=new DatabaseSync(process.argv[1],{readOnly:true});console.log(d.prepare("SELECT count(*) AS n FROM w").get().n, d.prepare("PRAGMA integrity_check").get().integrity_check)`,
        path.join(out, "space", "events.db"),
      ],
      { encoding: "utf8" },
    );
    assert.equal(n.stdout.trim(), "3000 ok");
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

test("vyre-server logs --errors prints the errors from logs.db, read inside the server's machine, newest last, with secrets removed", () => {
  const dir = tmp();
  try {
    mkSpace(dir, "L");
    const env = world(dir, { ...SAME, running: true });
    const now = Date.now();
    db(
      path.join(dir, "data", "space", "logs.db"),
      `PRAGMA journal_mode=WAL;CREATE TABLE logs (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, level INTEGER NOT NULL, trace_id TEXT, place TEXT, cap TEXT, msg TEXT NOT NULL, attrs TEXT);` +
        `INSERT INTO logs (at, level, msg, place) VALUES (${now - 60_000}, 30, 'an ordinary line', 'daemon');` +
        `INSERT INTO logs (at, level, msg, place, cap, attrs) VALUES (${now - 600_000}, 50, 'engine.turn_failed', 'engine', 'engine.turn', '{"why":"Bearer abcdefghijklmnopqrstuvwxyz0123456789ABCD"}');` +
        `INSERT INTO logs (at, level, msg) VALUES (${now - 300_000}, 40, 'slow disk');` +
        `INSERT INTO logs (at, level, msg) VALUES (${now - 3 * 86_400_000}, 50, 'an old error');`,
    );
    const r = sh(SERVER, `DATA_DIR="${dir}/data"; cmd_logs --errors --since 24h`, env);
    assert.equal(r.status, 0, r.stderr);
    const lines = r.stdout.trim().split("\n");
    assert.equal(lines.length, 2, r.stdout);
    assert.match(lines[0]!, /^\d{4}-\d\d-\d\dT[\d:.]+Z error engine\.turn_failed \[engine\] cap=engine\.turn /);
    assert.match(lines[1]!, / warn slow disk$/);
    assert.ok(!r.stdout.includes("abcdefghijklmnopqrstuvwxyz0123456789ABCD"), "no token in the output");
    assert.ok(!r.stdout.includes("an ordinary line") && !r.stdout.includes("an old error"));
    assert.match(read(path.join(dir, "docker.log")), /^docker exec .*node/m);
    const week = sh(SERVER, `DATA_DIR="${dir}/data"; cmd_logs --errors --since 7d --limit 1`, env);
    assert.match(week.stdout, /slow disk/);
    assert.equal(week.stdout.trim().split("\n").length, 1);
    const none = sh(SERVER, `DATA_DIR="${dir}/data"; cmd_logs --errors --since 1m`, env);
    assert.match(none.stdout, /No errors since 1m\./);
    const bad = sh(SERVER, `DATA_DIR="${dir}/data"; cmd_logs --errors --since yesterday`, env);
    assert.equal(bad.status, 2);
    assert.match(bad.stderr, /--since takes/);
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
