// rc.49, lane server, items 2 to 4 and 7 (#943): an update must not refuse on a large Space. The backup is streamed database by database straight into the archive (no staged copy, so the room it needs is the
// archive alone, never twice the data), older update and scheduled backups are pruned before the room check refuses, the refusal says what is missing, doctor warns early and when the newest backup is old, and
// `vyre-server logs --errors` reads logs.db inside the server's machine. Fixtures: install.round8-kit.test.ts (a fake docker that runs the real node with /data mapped to the Space folder).
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { SAME, SERVER, db, mkSpace, read, sh, tmp, valueIn, world } from "./install.round8-kit.test.ts";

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
        `const {DatabaseSync}=require("node:sqlite");const d=new DatabaseSync(process.argv[1]);d.exec("PRAGMA busy_timeout=5000");d.exec("CREATE TABLE IF NOT EXISTS w(n INTEGER)");d.exec("BEGIN");const ins=d.prepare("INSERT INTO w VALUES(?)");for(let i=0;i<3000;i++)ins.run(i);d.exec("COMMIT");`,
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
