// Two keys. A stable release is signed after a person says yes; a beta with nobody to ask. So only a machine that chose beta takes the beta key, and that key signs betas only.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRIPTS = ["vyre-server", "install.sh", "../macos/install.sh"].map((f) => path.join(HERE, f));

const openssl = (...args: string[]): void => assert.equal(spawnSync("openssl", args).status, 0, `openssl ${args[0]}`);

/** The machine follows `channel`; the feed offers `version`, its manifest says `says`, signed with `signer`. */
function read(
  script: string,
  channel: string,
  signer: "release" | "beta" | "other",
  version: string,
  says = channel,
): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-keys-"));
  const at = (name: string): string => path.join(dir, name);
  for (const who of ["release", "beta", "other"]) {
    openssl("genpkey", "-algorithm", "ed25519", "-out", at(`${who}.key`));
    openssl("pkey", "-in", at(`${who}.key`), "-pubout", "-out", at(`${who}.pub`));
  }
  const manifest = JSON.stringify({ v: 1, channel: says, server: { version, tarball: "", sha256: "a".repeat(64) } });
  fs.writeFileSync(at("m.json"), manifest);
  fs.writeFileSync(at("m.msg"), `vyre-release-sums\n${manifest}`);
  openssl("pkeyutl", "-sign", "-inkey", at(`${signer}.key`), "-rawin", "-in", at("m.msg"), "-out", at("m.raw"));
  fs.writeFileSync(at("m.sig"), `${fs.readFileSync(at("m.raw")).toString("base64")}\n`);
  // the manifest names no artifact: a read that gets past every check stops there, with that message
  const stubs = `TMP=${dir}; UPDATE_URL=https://x.example/; CHANNEL=${channel}; WANT=; fetch(){ case "$1" in *.sig) cp "${at("m.sig")}" "$2" ;; *) cp "${at("m.json")}" "$2" ;; esac; }; fetch_release`;
  const r = spawnSync("sh", ["-c", `. "${script}"\n${stubs}`], {
    encoding: "utf8",
    env: {
      PATH: process.env.PATH ?? "",
      VYRE_SOURCE_ONLY: "1",
      VYRE_TEST_MODE: "1",
      VYRE_DIR: dir,
      HOME: dir,
      VYRE_RELEASE_KEY_PEM: at("release.pub"),
      VYRE_RELEASE_BETA_KEY_PEM: at("beta.pub"),
    },
  });
  fs.rmSync(dir, { recursive: true, force: true });
  return r.stdout + r.stderr;
}

const TAKEN = /names no artifact/;

for (const script of SCRIPTS) {
  const name = path.relative(HERE, script);
  test(`${name}: the beta key is taken on the beta channel only`, () => {
    assert.match(read(script, "beta", "beta", "2.0.1-beta.2"), TAKEN);
    assert.match(read(script, "beta", "release", "2.0.1-beta.1"), TAKEN);
    assert.match(read(script, "beta", "release", "2.0.1", "stable"), TAKEN);
    assert.match(read(script, "stable", "release", "2.0.1"), TAKEN);
    assert.match(
      read(script, "stable", "beta", "2.0.1", "stable"),
      /signature does not match/,
      "whatever the file says about itself",
    );
    assert.match(read(script, "nightly", "beta", "2.0.1-beta.2"), /signature does not match/);
    assert.match(read(script, "beta", "other", "2.0.1-beta.2"), /signature does not match/);
  });
  test(`${name}: a stable machine never runs a version called beta, and the beta key signs betas only`, () => {
    assert.match(read(script, "stable", "release", "2.0.1-beta.2", "stable"), /is a beta/);
    assert.match(read(script, "beta", "beta", "2.0.1"), /signs betas only/);
    assert.match(read(script, "beta", "beta", "2.0.1", "stable"), /signs betas only/);
  });
}

test("the beta key from the environment counts in test mode only", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-keys-"));
  const r = spawnSync("sh", ["-c", `. "${SCRIPTS[0]}"\nTMP=${dir}; cat "$(beta_key_file)"`], {
    encoding: "utf8",
    env: {
      PATH: process.env.PATH ?? "",
      VYRE_SOURCE_ONLY: "1",
      VYRE_DIR: dir,
      VYRE_RELEASE_BETA_KEY_PEM: "/nonexistent",
    },
  });
  assert.match(r.stdout, /BEGIN PUBLIC KEY/, "the pinned key, not the one from the environment");
  fs.rmSync(dir, { recursive: true, force: true });
});
