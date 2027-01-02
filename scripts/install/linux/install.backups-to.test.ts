// `vyre-server backups-to`: the setting changes only after a backup was written to the new folder and read back.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SERVER = path.join(path.dirname(fileURLToPath(import.meta.url)), "vyre-server");
const made: string[] = [];
test.after(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });

function run(opts: { to?: (dir: string) => string; answers?: string; backup?: string; disk?: "same" | "other"; os?: string } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-backups-to-test-"));
  made.push(dir);
  fs.mkdirSync(path.join(dir, "data/space"), { recursive: true });
  fs.mkdirSync(path.join(dir, "drive"));
  const to = opts.to ? opts.to(dir) : path.join(dir, "drive/vyre");
  const log = path.join(dir, "log");
  const stubs = `
lock_update_operation() { :; }
spacedb_os() { echo ${opts.os ?? "Darwin"}; }
disk_of() { case "$1" in "${dir}/data") echo data ;; *) echo ${opts.disk === "same" ? "data" : "drive"} ;; esac; }
cmd_start() { echo "start $BACKUP_DIR" >>"${log}"; }
backup_data() { BACKUP_FILE="$BACKUP_DIR/b.tar.gz"; ${opts.backup ?? 'echo x | gzip >"$BACKUP_FILE"'}; }
`;
  const r = spawnSync("sh", ["-c", `. "${SERVER}"\n${stubs}\ncmd_backups_to "${to}"`], { encoding: "utf8", input: opts.answers ?? "yes\n", env: { ...process.env, VYRE_SOURCE_ONLY: "1", VYRE_TEST_MODE: "1", VYRE_DIR: dir } });
  const setting = path.join(dir, "backup-dir");
  return { dir, to, status: r.status, out: r.stdout + r.stderr, setting: fs.existsSync(setting) ? fs.readFileSync(setting, "utf8").trim() : "", log: fs.existsSync(log) ? fs.readFileSync(log, "utf8") : "" };
}

test("a new folder on a drive is made, tried, and then kept", () => {
  const r = run();
  assert.equal(r.status, 0, r.out);
  assert.equal(r.setting, r.to);
  assert.match(r.out, /read back/);
});

test("a backup that cannot be written leaves the old folder in use and starts on it again", () => {
  for (const backup of ["return 1", 'echo not-a-backup >"$BACKUP_FILE"', "exit 1"]) {
    const r = run({ backup });
    assert.notEqual(r.status, 0, r.out);
    assert.equal(r.setting, "", r.out);
    assert.match(r.log.trim().split("\n").at(-1)!, new RegExp(`start ${r.dir}/backups$`));
  }
});

test("it says the folder will hold the keys, and writes nothing without a yes", () => {
  const r = run({ answers: "\n" });
  assert.notEqual(r.status, 0);
  assert.match(r.out, /hold your keys/);
  assert.equal(r.setting, "");
  assert.equal(r.log, "");
  assert.ok(!fs.existsSync(r.to));
});

test("the same disk as the data is used only when the person types same", () => {
  const no = run({ disk: "same", answers: "y\n" });
  assert.notEqual(no.status, 0);
  assert.equal(no.setting, "");
  assert.ok(!fs.existsSync(no.to));
  const yes = run({ disk: "same", answers: "same\nyes\n" });
  assert.equal(yes.status, 0, yes.out);
  assert.equal(yes.setting, yes.to);
});

test("a folder that is not there, is inside the data, or cannot be written by the server changes nothing", () => {
  const cases = [
    run({ to: (d) => path.join(d, "unplugged/vyre") }),
    run({ to: (d) => path.join(d, "data/space/b") }),
    run({ to: () => "relative/folder" }),
    ...(process.getuid?.() === 0 ? [run({ os: "Linux", to: (d) => path.join(d, "drive") })] : []),
  ];
  for (const r of cases) {
    assert.notEqual(r.status, 0, r.out);
    assert.equal(r.setting, "", r.out);
    assert.equal(r.log, "", r.out);
  }
});
