// The disk runs full in the middle of an update. Going back must need no room, settings are written whole or not at all, and a way back that could not be finished stays noted for the next start.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { SERVER, sh, tmp } from "./install.round8-kit.test.ts";

const IMG = { "1.0.0": `r.example/v@sha256:${"a".repeat(64)}`, "1.1.0": `r.example/v@sha256:${"b".repeat(64)}` };
// From here on no file takes a single byte more, and moving, linking and removing still work: what a full disk does.
const FULL = "trap '' 25; ulimit -f 0;";
const QUIET = "dc() { :; }; refresh_disk_env() { :; }; ensure_metadata_block() { :; }; ensure_userns() { :; }; refresh_bin() { :; }; resume_strays() { :; };";
const SETTINGS = `VYRE_PORT=8420\nVYRE_ADDRESS=x.example\nVYRE_IMAGE=${IMG["1.0.0"]}\n`;

function world(run: (w: { dir: string; go: (body: string) => ReturnType<typeof sh>; state: () => object }) => void) {
  const dir = tmp();
  try {
    for (const [v, img] of Object.entries(IMG)) {
      fs.mkdirSync(path.join(dir, "releases", v), { recursive: true });
      for (const [f, text] of [[".complete", ""], ["VERSION", `${v}\n`], ["images.lock", `VYRE_IMAGE=${img}\n`]]) fs.writeFileSync(path.join(dir, "releases", v, f!), text!);
    }
    fs.symlinkSync("releases/1.0.0", path.join(dir, "current"));
    fs.writeFileSync(path.join(dir, "compose.env"), SETTINGS);
    fs.mkdirSync(path.join(dir, "state"));
    fs.writeFileSync(path.join(dir, "boot-now"), "boot-one\n");
    const env = { VYRE_DIR: dir, TMPDIR: dir, VYRE_TEST_BOOT_ID_FILE: path.join(dir, "boot-now") };
    run({
      dir,
      go: (body) => sh(SERVER, `trap cleanup EXIT; ${QUIET} ${body}`, env),
      state: () => {
        const now = fs.readFileSync(path.join(dir, "compose.env"), "utf8");
        const image = Object.entries(IMG).find(([, i]) => now.includes(`VYRE_IMAGE=${i}\n`))?.[0] ?? "none";
        return { program: fs.readlinkSync(path.join(dir, "current")).replace("releases/", ""), image, noted: fs.existsSync(path.join(dir, "state", "update.pending")) };
      },
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
const SWITCH = "lock_update_operation; note_before_switch releases/1.0.0; set_current 1.1.0; sync_image;";

test("the disk is full when the new version fails: the version before is put back whole, with its own settings", () => {
  world(({ dir, go, state }) => {
    const r = go(`${SWITCH} ${FULL} switch_back 1.0.0`);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(state(), { program: "1.0.0", image: "1.0.0", noted: false });
    assert.equal(fs.readFileSync(path.join(dir, "compose.env"), "utf8"), SETTINGS);
    assert.deepEqual(fs.readdirSync(path.join(dir, "state")), [], "nothing is left behind");
  });
});

test("the power goes too, right after the settings were put back: the next start finishes it, still without room", () => {
  world(({ go, state }) => {
    go(`${SWITCH} set_current() { trap - EXIT; kill -9 $$; }; ${FULL} switch_back 1.0.0`);
    assert.deepEqual(state(), { program: "1.1.0", image: "1.0.0", noted: true });
    const none = go(`${FULL} lock_update_operation`);
    assert.equal(none.status, 1);
    assert.match(none.stderr, /no room .* nothing was changed/);
    assert.deepEqual(state(), { program: "1.1.0", image: "1.0.0", noted: true });
    const r = go(`command mkdir -p "$DIR/state/update.lock"; ${FULL} recover_pending`);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(state(), { program: "1.0.0", image: "1.0.0", noted: false });
  });
});

test("the settings of the version before can not be written at all: nothing is mixed, and the next start with room finishes it", () => {
  world(({ dir, go, state }) => {
    go(SWITCH);
    fs.rmSync(path.join(dir, "state", "compose.env.before"), { force: true });
    const r = go(`${FULL} recover_pending`);
    assert.notEqual(r.status, 0);
    assert.deepEqual(state(), { program: "1.1.0", image: "1.1.0", noted: true });
    assert.equal(go("lock_update_operation").status, 0);
    assert.deepEqual(state(), { program: "1.0.0", image: "1.0.0", noted: false });
  });
});

test("a command that finds an unfinished way back it can not finish says so and starts nothing", () => {
  world(({ dir, go, state }) => {
    go(SWITCH);
    const r = go(`dc() { : >"${dir}/started"; }; switch_back() { return 1; }; lock_update_operation; echo went on`);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /room/);
    assert.doesNotMatch(r.stdout, /went on/);
    assert.equal(fs.existsSync(path.join(dir, "started")), false);
    assert.deepEqual(state(), { program: "1.1.0", image: "1.1.0", noted: true });
  });
});

test("no room to note the version before: the switch does not begin, and the last note of it is not emptied", () => {
  world(({ dir, go, state }) => {
    fs.writeFileSync(path.join(dir, "previous"), "releases/0.9.0\n");
    const r = go(`${FULL} note_before_switch releases/1.0.0 || exit 9`);
    assert.equal(r.status, 9, r.stderr);
    assert.deepEqual(state(), { program: "1.0.0", image: "1.0.0", noted: false });
    assert.equal(fs.readFileSync(path.join(dir, "previous"), "utf8"), "releases/0.9.0\n");
  });
});

for (const [what, body] of [
  ["a setting is removed", "env_set VYRE_ADDRESS ''"],
  ["a setting is changed", "env_set VYRE_ADDRESS y.example"],
  ["the image is set", "sync_image 1.1.0"],
] as const) {
  test(`${what} on a full disk: the settings stay whole and the command says it failed`, () => {
    world(({ dir, go }) => {
      const r = go(`${FULL} ${body}`);
      assert.notEqual(r.status, 0);
      assert.equal(fs.readFileSync(path.join(dir, "compose.env"), "utf8"), SETTINGS);
      assert.equal(fs.existsSync(path.join(dir, "compose.env.new")), false);
    });
  });
}

// Everything around the switch that is not about the disk, so the real update runs from the note to its last line.
const UPDATE = "STOPPED_BACKUP=0; from=1.0.0; REL_VERSION=1.1.0; started=$(date +%s); CHANNEL=early; UPDATE_URL=https://u.example; second_copy_room() { :; }; prewarm_cache() { :; }; backup_data() { BACKUP_FILE=$DIR/b; }; backup_note() { :; }; end_answers() { :; }; stop_strays() { :; }; keep_first_backup() { :; }; prune_releases() { :; }; prune_images() { :; }; ensure_schedules() { :; }; up_stack() { :; }; server_said() { :; }; docker() { :; }; space_serves_domain() { return 1; }; lock_update_operation;";

test("the disk runs full right after the new version is healthy: the update is done, and nothing is left for a clean-up to undo", () => {
  world(({ dir, go, state }) => {
    fs.writeFileSync(path.join(dir, "channel"), "stable\n");
    const r = go(`${UPDATE} wait_healthy() { ${FULL} }; update_apply`);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(state(), { program: "1.1.0", image: "1.1.0", noted: false });
    assert.equal(fs.readFileSync(path.join(dir, "channel"), "utf8"), "stable\n", "the choice that could not be written stays as it was");
    assert.doesNotMatch(r.stderr, /I\/O error|write error|File too large/);
  });
});

test("the output goes to a file on the same full disk and the new version fails: the version before still comes back whole", () => {
  world(({ dir, go, state }) => {
    const r = go(`${UPDATE} n=0; wait_healthy() { n=$((n+1)); ${FULL} [ "$n" = 2 ]; }; update_apply >"${dir}/log" 2>&1`);
    assert.equal(r.status, 4, r.stderr);
    assert.deepEqual(state(), { program: "1.0.0", image: "1.0.0", noted: false });
  });
});

test("neither version gets healthy: making room comes before the backup when the disk is full, and is not named when it is not", () => {
  world(({ go }) => {
    const last = (free: number) => go(`${UPDATE} df() { printf 'head\\n/dev/x 1 1 ${free} 1%% /\\n'; }; wait_healthy() { return 1; }; update_apply`);
    const full = last(42);
    assert.equal(full.status, 5, full.stderr);
    assert.match(full.stderr, /Only 42 MB is free.*\n.*vyre-server start[\s\S]*Only if [\s\S]*vyre-server restore/);
    const room = last(90000);
    assert.equal(room.status, 5, room.stderr);
    assert.doesNotMatch(room.stderr, /is free/);
    assert.match(room.stderr, /vyre-server restore/);
  });
});

for (const [what, waiting, code] of [
  ["somebody stops the update", "kill -INT $$; sleep 1;", 143],
  ["neither version gets healthy", "return 1;", 5],
] as const) {
  test(`the output goes to a file on the same full disk and ${what}: the version before is put back, and the exit code is the right one`, () => {
    world(({ dir, go, state }) => {
      const r = go(`${UPDATE} wait_healthy() { ${FULL} ${waiting} }; trap update_interrupted INT; update_apply >"${dir}/log" 2>&1`);
      assert.equal(r.status, code, r.stderr);
      assert.deepEqual(state(), { program: "1.0.0", image: "1.0.0", noted: false });
    });
  });
}

test("an update with room writes down the channel, the address and the result", () => {
  world(({ dir, go }) => {
    const r = go(`${UPDATE} wait_healthy() { :; }; update_apply`);
    assert.equal(r.status, 0, r.stderr);
    const text = (f: string) => fs.readFileSync(path.join(dir, f), "utf8");
    assert.deepEqual([text("channel"), text("update-url"), text("state/last-update-result")], ["early\n", "https://u.example\n", "ok\n"]);
    assert.match(text("state/updates.tsv"), /\t1\.0\.0\t1\.1\.0\tok\t/);
  });
});

test("a person goes back and the disk runs full on the way: it ends well, and the version before is still named", () => {
  world(({ dir, go, state }) => {
    go(`${SWITCH} rm -f "$(PENDING_FILE)" "$(ENV_BEFORE)" "$DIR/state/update.nobody"`);
    const r = go(`ensure_metadata_block() { ${FULL} }; up_stack() { :; }; wait_healthy() { :; }; cmd_rollback`);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Running 1\.0\.0/);
    assert.deepEqual(state(), { program: "1.0.0", image: "1.0.0", noted: false });
    assert.equal(fs.readFileSync(path.join(dir, "previous"), "utf8"), "releases/1.0.0\n");
    assert.doesNotMatch(r.stderr, /I\/O error|write error|File too large/);
  });
});

test("the look at the disk on each start never empties the settings when there is no room", () => {
  const dir = tmp();
  try {
    fs.writeFileSync(path.join(dir, "compose.env"), SETTINGS);
    sh(SERVER, `disk_encrypted() { return 1; }; docker_root_dir() { :; }; enc_choice() { enc_kind=; enc_since=; }; ${FULL} refresh_disk_env || true`, { VYRE_DIR: dir, TMPDIR: dir });
    assert.equal(fs.readFileSync(path.join(dir, "compose.env"), "utf8"), SETTINGS);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
