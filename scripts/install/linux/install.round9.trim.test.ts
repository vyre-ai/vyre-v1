// Round 9 of the installer (#943, 1 Dec 2026): on a Mac whose Docker runs in Colima the update refused with "not enough room for a backup" although the VM held tens of GB it had freed and
// never given back. update and doctor now run `colima ssh -p <profile> -- sudo fstrim -av` before the room check (best effort, never fatal), and the refusal says how much is missing.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { MAC_ENV, SAME, SERVER, mkSpace, read, sh, tmp, world } from "./install.round8-kit.test.ts";

/** A colima that records its arguments (and fails when asked), and a df that says how much is free. */
function tools(dir: string, o: { colimaFails?: boolean; freeMb?: number } = {}): Record<string, string> {
  const env = world(dir, SAME);
  const bin = path.join(dir, "fakebin");
  fs.writeFileSync(
    path.join(bin, "colima"),
    `#!/bin/sh\nprintf '%s\\n' "colima $*" >>"${dir}/colima.log"\n${o.colimaFails ? "exit 1" : "exit 0"}\n`,
    { mode: 0o755 },
  );
  if (o.freeMb !== undefined)
    fs.writeFileSync(
      path.join(bin, "df"),
      `#!/bin/sh\nprintf 'Filesystem 1048576-blocks Used Available Capacity Mounted on\\n/dev/x 100000 1 ${o.freeMb} 1%% /\\n'\n`,
      { mode: 0o755 },
    );
  return env;
}

test("on a Mac with Colima, trim_colima runs fstrim in the named profile; on Linux, or without Colima, it does nothing", () => {
  const dir = tmp();
  try {
    mkSpace(dir, "T");
    const env = tools(dir);
    const mac = sh(SERVER, `trim_colima`, { ...env, ...MAC_ENV, COLIMA_PROFILE: "vyre" });
    assert.equal(mac.status, 0, mac.stderr);
    assert.match(read(path.join(dir, "colima.log")), /^colima ssh -p vyre -- sudo fstrim -av$/m);
    fs.rmSync(path.join(dir, "colima.log"));
    const def = sh(SERVER, `trim_colima`, { ...env, ...MAC_ENV });
    assert.equal(def.status, 0, def.stderr);
    assert.match(
      read(path.join(dir, "colima.log")),
      /^colima ssh -p default -- sudo fstrim -av$/m,
      "the default profile",
    );
    fs.rmSync(path.join(dir, "colima.log"));
    const linux = sh(SERVER, `trim_colima`, { ...env, VYRE_TEST_OS: "Linux" });
    assert.equal(linux.status, 0, linux.stderr);
    assert.equal(read(path.join(dir, "colima.log")), "", "Linux has no Colima VM to trim");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a trim that fails is never fatal: trim_colima returns 0 and the backup goes on", () => {
  const dir = tmp();
  try {
    mkSpace(dir, "T");
    const env = tools(dir, { colimaFails: true });
    const r = sh(SERVER, `trim_colima; echo after`, { ...env, ...MAC_ENV });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /after/);
    const bk = sh(SERVER, `DATA_DIR="${dir}/data"; dc(){ :; }; backup_data manual live`, { ...env, ...MAC_ENV });
    assert.equal(bk.status, 0, bk.stderr + bk.stdout);
    assert.match(read(path.join(dir, "colima.log")), /fstrim/, "the backup tried the trim first");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("when the backup still does not fit, the message says how much room is missing, after the trim ran", () => {
  const dir = tmp();
  try {
    mkSpace(dir, "T");
    const env = tools(dir, { freeMb: 100 });
    const r = sh(SERVER, `DATA_DIR="${dir}/data"; dc(){ :; }; backup_data manual live`, { ...env, ...MAC_ENV });
    assert.notEqual(r.status, 0, "refused");
    assert.match(r.stderr, /not enough room for a backup/);
    assert.match(r.stderr, /100 MB free; the backup needs \d+ MB, so \d+ MB more must be free/);
    assert.match(r.stderr, /nothing was changed/);
    assert.match(read(path.join(dir, "colima.log")), /fstrim/, "the trim ran before the refusal");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
