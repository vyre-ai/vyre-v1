// The power goes while an update switches releases, and the computer starts again. What the disk then holds decides what runs: a note that lost its text, a lock whose number another program has now.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { SERVER, sh, tmp } from "./install.round8-kit.test.ts";

const IMG = { "1.0.0": `r.example/v@sha256:${"a".repeat(64)}`, "1.1.0": `r.example/v@sha256:${"b".repeat(64)}` };

/** An install that was cut off after `current` moved to 1.1.0 and before the image did. */
function cutOff(o: { pending: string; pid?: string; boot?: string; now?: string }) {
  const dir = tmp();
  try {
    for (const [v, img] of Object.entries(IMG)) {
      fs.mkdirSync(path.join(dir, "releases", v), { recursive: true });
      fs.writeFileSync(path.join(dir, "releases", v, ".complete"), "");
      fs.writeFileSync(path.join(dir, "releases", v, "VERSION"), `${v}\n`);
      fs.writeFileSync(path.join(dir, "releases", v, "images.lock"), `VYRE_IMAGE=${img}\n`);
    }
    fs.symlinkSync("releases/1.1.0", path.join(dir, "current"));
    fs.writeFileSync(path.join(dir, "compose.env"), `VYRE_PORT=8420\nVYRE_ADDRESS=x.example\nVYRE_IMAGE=${IMG["1.0.0"]}\n`);
    const lock = path.join(dir, "state", "update.lock");
    fs.mkdirSync(lock, { recursive: true });
    fs.writeFileSync(path.join(dir, "state", "update.pending"), o.pending);
    fs.writeFileSync(path.join(lock, "pid"), o.pid ?? "999999999\n");
    if (o.boot) fs.writeFileSync(path.join(dir, "state", "update.boot"), `${o.pid?.trim() || "4242"} ${o.boot}\n`);
    fs.writeFileSync(path.join(dir, "boot-now"), `${o.now ?? "boot-two"}\n`);
    const r = sh(SERVER, "trap cleanup EXIT; dc() { :; }; refresh_disk_env() { :; }; lock_update_operation", {
      VYRE_DIR: dir, TMPDIR: dir, VYRE_TEST_MODE: "1", VYRE_TEST_BOOT_ID_FILE: path.join(dir, "boot-now"),
    });
    return {
      ...r,
      current: fs.readlinkSync(path.join(dir, "current")).replace("releases/", ""),
      image: fs.readFileSync(path.join(dir, "compose.env"), "utf8").match(/^VYRE_IMAGE=(.*)$/m)?.[1],
      pending: fs.existsSync(path.join(dir, "state", "update.pending")),
      left: fs.readdirSync(path.join(dir, "state")).filter((f) => /^update\.(lock|boot)$/.test(f)),
    };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("cut off in the middle of the switch: the version before is put back, program and image", () => {
  const r = cutOff({ pending: "releases/1.0.0\n" });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual([r.current, r.image, r.pending], ["1.0.0", IMG["1.0.0"], false]);
});

test("the note of the version before lost its text: the server never starts with the program of one version and the image of another", () => {
  const r = cutOff({ pending: "" });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.image, IMG[r.current as keyof typeof IMG], `program ${r.current}`);
});

// this test's own process is alive: the number the lock names belongs to a running program
for (const pid of [`${process.pid}\n`, ""]) {
  test(`a lock from before the computer restarted is no running update, ${pid ? "also when another program has its number now" : "also when its number was lost"}`, () => {
    const r = cutOff({ pending: "releases/1.0.0\n", pid, boot: "boot-one" });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.current, "1.0.0");
    assert.deepEqual(r.left, [], "the lock and its note are gone together");
  });
}

test("a running update of this start of the computer keeps its lock", () => {
  const r = cutOff({ pending: "releases/1.0.0\n", pid: `${process.pid}\n`, boot: "boot-one", now: "boot-one" });
  assert.equal(r.status, 75, r.stderr);
  assert.deepEqual([r.current, r.pending], ["1.1.0", true], "nothing was touched");
});

test("the start a lock names counts for that lock only: one left by an earlier update says nothing about a running one", () => {
  const dir = tmp();
  try {
    const lock = path.join(dir, "state", "update.lock");
    fs.mkdirSync(lock, { recursive: true });
    fs.writeFileSync(path.join(lock, "pid"), `${process.pid}\n`);
    fs.writeFileSync(path.join(dir, "state", "update.boot"), "4242 boot-one\n");
    fs.writeFileSync(path.join(dir, "boot-now"), "boot-two\n");
    const r = sh(SERVER, "trap cleanup EXIT; lock_update_operation", { VYRE_DIR: dir, TMPDIR: dir, VYRE_TEST_MODE: "1", VYRE_TEST_BOOT_ID_FILE: path.join(dir, "boot-now") });
    assert.equal(r.status, 75, r.stderr);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the note and the lock are on the disk before the switch, and new settings before they take the place of the old ones", () => {
  const dir = tmp();
  try {
    fs.mkdirSync(path.join(dir, "bin"));
    fs.writeFileSync(path.join(dir, "bin", "sync"), `#!/bin/sh\nfor f in "$@"; do echo "$(basename "$f") $(head -c 14 "$f" 2>/dev/null | head -n 1)"; done >>"${dir}/synced"\n`, { mode: 0o755 });
    fs.mkdirSync(path.join(dir, "state", "update.lock"), { recursive: true });
    fs.writeFileSync(path.join(dir, "compose.env"), "A=1\n");
    const r = sh(SERVER, `PATH="${dir}/bin:$PATH"; note_before_switch releases/1.0.0; echo -- >>"${dir}/synced"; env_set A 2`, { VYRE_DIR: dir, TMPDIR: dir });
    assert.equal(r.status, 0, r.stderr);
    const [note, settings] = fs.readFileSync(path.join(dir, "synced"), "utf8").split("--\n");
    assert.match(note!, /^update\.pending releases\/1\.0\.0$/m);
    assert.match(note!, /^update\.lock /m);
    assert.match(settings!, /^compose\.env\.new A=2$/m);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
