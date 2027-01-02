// `vyre-server move`: another computer becomes the home. Two homes in temp folders, a fake ssh that runs the far side's commands on the second one. The promise under test: at every
// way out exactly one home may run, and the old one keeps its data.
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

/** The old home's folder and the stubs: dc, backup and ssh write what they were asked into `log`. `far` says what goes wrong over there. */
function move(answers: string[], far: Record<string, string> = {}, name = "root@new.example", before: (dir: string) => void = () => {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-move-test-"));
  made.push(dir);
  fs.mkdirSync(path.join(dir, "data/space"), { recursive: true });
  fs.writeFileSync(path.join(dir, "data/space/events.db"), "the data");
  fs.writeFileSync(path.join(dir, "compose.env"), `VYRE_ADDRESS=\nVYRE_RELAY_URL=https://relay.example\nVYRE_DATA=${dir}/data\n`);
  const log = path.join(dir, "log");
  fs.mkdirSync(path.join(dir, "far"));
  before(dir);
  const stubs = `
cur_version() { echo 2.0.0; }
backup_size_mb() { echo 1; }
lock_update_operation() { :; }
on_disk() { :; }
dc() { echo "here dc $1" >>"${log}"; }
resume_strays() { :; }
backup_data() { echo "here backup $1 keep=$BACKUP_KEEP_STOPPED" >>"${log}"; BACKUP_FILE="${dir}/copy.tar.gz"; echo whole >"$BACKUP_FILE"; }
ssh() {
  while [ "$1" = -o ]; do [ "$3" != -O ] || return 0; shift 2; done
  shift
  echo "far $*" >>"${log}"
  case "$*" in
    "id -u") echo 0 ;;
    "vyre-server move --facts") printf '%s\\nversion=%s\\nVYRE_ADDRESS=%s\\nVYRE_RELAY_URL=https://relay.example\\nclaimed=%s\\nfree_mb=%s\\n' "\${FAR_MOVED:-}" "\${FAR_VERSION:-2.0.0}" "\${FAR_ADDRESS:-}" "\${FAR_CLAIMED:-0}" "\${FAR_FREE:-100000}" ;;
    "mktemp "*) echo "\${FAR_TMP:-/var/tmp/vyre-move.Ab12}" ;;
    "tee "*) cat >"${dir}/arrived" ;;
    "vyre-server move --sum "*) sum_of "${dir}/\${FAR_BROKEN:-arrived}" ;;
    "vyre-server restore "*) [ -f "${dir}/moved" ] && echo "held before restore" >>"${log}"; return \${FAR_RESTORE:-0} ;;
    "vyre-server move --hold"|"vyre-server move --unhold")
      [ "\${FAR_STOP:-0}" = 0 ] || return "$FAR_STOP"
      ( DIR="${dir}/far"; dc() { echo "far dc $1" >>"${log}"; }; cmd_stop() { :; }; cmd_move "\${*##* }" ) ;;
  esac
}
`;
  const r = spawnSync("sh", ["-c", `. "${SERVER}"\n${stubs}\ncmd_move '${name}'`], {
    encoding: "utf8",
    input: answers.map((a) => `${a}\n`).join(""),
    env: { ...process.env, VYRE_SOURCE_ONLY: "1", VYRE_TEST_MODE: "1", VYRE_DIR: dir, ...far },
  });
  const said = fs.existsSync(log) ? fs.readFileSync(log, "utf8") : "";
  return {
    status: r.status,
    out: r.stdout + r.stderr,
    log: said,
    held: fs.existsSync(path.join(dir, "moved")),
    farHeld: fs.existsSync(path.join(dir, "far/moved")),
    data: fs.readFileSync(path.join(dir, "data/space/events.db"), "utf8"),
    dir,
  };
}
const startedHere = (log: string): boolean => log.includes("here dc up");

test("move, then keep: the old home is held with its data, and never starts by itself", () => {
  const r = move(["move", "keep"]);
  assert.equal(r.status, 0, r.out);
  assert.ok(r.held, r.out);
  assert.ok(!startedHere(r.log), r.log);
  assert.equal(r.data, "the data");
  assert.match(r.log, /here backup move keep=1/);
  assert.match(r.log, /held before restore/);
  const again = spawnSync("sh", ["-c", `. "${SERVER}"\ncur_dir() { echo /nowhere; }\ndc up -d`], { encoding: "utf8", env: { ...process.env, VYRE_SOURCE_ONLY: "1", VYRE_DIR: r.dir } });
  assert.notEqual(again.status, 0);
  assert.match(again.stderr, /moved to root@new\.example/);
});

test("without the typed yes nothing stops", () => {
  const r = move(["yes"]);
  assert.notEqual(r.status, 0);
  assert.ok(!r.log.includes("here backup") && !r.held, r.log);
});

for (const [what, far] of [
  ["another version there", { FAR_VERSION: "1.9.0" }],
  ["no room there", { FAR_FREE: "10" }],
] as const) {
  test(`${what}: refused before anything stops`, () => {
    const r = move(["move", "keep"], far);
    assert.notEqual(r.status, 0);
    assert.ok(!r.log.includes("here backup") && !r.held, r.log);
  });
}

test("someone's Space already there needs the word replace", () => {
  assert.ok(!move(["move"], { FAR_CLAIMED: "1" }).log.includes("here backup"));
  assert.equal(move(["replace", "keep"], { FAR_CLAIMED: "1" }).status, 0);
});

const server = (dir: string, script: string) => spawnSync("sh", ["-c", `. "${SERVER}"\ncur_dir() { echo /nowhere; }\n${script}`], { encoding: "utf8", env: { ...process.env, VYRE_SOURCE_ONLY: "1", VYRE_DIR: dir } });

for (const [what, answers, far] of [
  ["a file that arrives damaged", ["move", "keep"], { FAR_BROKEN: "compose.env" }],
  ["a restore that fails there", ["move", "keep"], { FAR_RESTORE: "1" }],
  ["an answer other than keep", ["move", "no"], {}],
  ["no answer at all after the move", ["move"], {}],
] as const) {
  test(`${what}: this computer is the home again and the other one cannot start`, () => {
    const r = move([...answers], far);
    assert.notEqual(r.status, 0, r.out);
    assert.ok(startedHere(r.log), r.out + r.log);
    assert.ok(!r.held, r.out);
    assert.equal(r.data, "the data");
    assert.match(r.log, /far rm -f \/var\/tmp\/vyre-move\.Ab12/);
    if ("FAR_BROKEN" in far) return void assert.ok(!r.log.includes("far vyre-server restore"), r.log);
    assert.ok(r.farHeld, r.out + r.log);
    const reboot = server(path.join(r.dir, "far"), "dc up -d");
    assert.notEqual(reboot.status, 0);
    assert.match(reboot.stderr, /never two homes/);
    // a second try is not refused, and the mark is lifted only for the restore
    assert.ok(!server(path.join(r.dir, "far"), "move_facts").stdout.includes("moved=1"));
    server(path.join(r.dir, "far"), "cmd_move --unhold");
    assert.ok(!fs.existsSync(path.join(r.dir, "far/moved")));
  });
}

for (const [what, far, name, before] of [
  ["another address setting there", { FAR_ADDRESS: "a.example" }, "root@new.example", undefined],
  ["an old home there", { FAR_MOVED: "moved=1" }, "root@new.example", undefined],
  ["a name that is not a computer's", {}, "root@x;true", undefined],
  ["a home already moved from here", {}, "root@new.example", (d: string) => fs.writeFileSync(path.join(d, "moved"), "to=x\n")],
] as const) {
  test(`${what}: refused before anything stops`, () => {
    const r = move(["move", "keep"], far, name, before);
    assert.notEqual(r.status, 0, r.out);
    assert.ok(!r.log.includes("here backup"), r.log);
  });
}

test("an unexpected file name from the other computer is never written to", () => {
  const r = move(["move", "keep"], { FAR_TMP: "/etc/passwd" });
  assert.notEqual(r.status, 0, r.out);
  assert.ok(!r.log.includes("far tee") && !r.log.includes("far rm"), r.log);
  assert.ok(startedHere(r.log) && !r.held, r.log);
});

test("the new one can not be stopped: this one stays stopped, so there are never two", () => {
  const r = move(["move", "no"], { FAR_STOP: "255" });
  assert.ok(r.held && !startedHere(r.log), r.out + r.log);
  assert.match(r.out, /move --back/);
});

test("a held computer: no restore, no rollback, and an old home is not updated", () => {
  const r = move(["move", "keep"]);
  const run = (script: string) => server(r.dir, `lock_update_operation() { echo LOCKED; }\nensure_metadata_block() { echo TOUCHED; }\n${script}`);
  const restore = run("cmd_restore /nowhere.tar.gz --yes");
  assert.notEqual(restore.status, 0);
  assert.match(restore.stderr, /held after a move/);
  const update = run("cmd_update");
  assert.equal(update.status, 0, update.stderr);
  assert.match(update.stdout, /not updated/);
  const back = run("cmd_rollback");
  assert.notEqual(back.status, 0);
  assert.match(back.stderr, /held after a move/);
  for (const x of [restore, update, back]) assert.ok(!/LOCKED|TOUCHED/.test(x.stdout), x.stdout);
});

test("a second try onto a computer that holds the copy of a first one works", () => {
  const first = move(["move", "no"]);
  assert.ok(first.farHeld, first.out);
  const r = move(["move", "keep"], {}, "root@new.example", (dir) => fs.copyFileSync(path.join(first.dir, "far/moved"), path.join(dir, "far/moved")));
  assert.equal(r.status, 0, r.out);
  assert.match(r.log, /far vyre-server move --unhold/);
  assert.ok(!r.farHeld, r.out);
});
