// The release stamp: a stamped build is a release that refuses the dev flag; a bad or missing key stamps nothing.
import test from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { ed25519Pair } from "../../kernel/src/seal/index.ts";
import { createTestClock } from "../../kernel/src/clock/index.ts";
import { createLicenseKeeper } from "../../kernel/src/license/keeper.ts";
import { DevModeRefused } from "../../kernel/src/license/dev.ts";
import { StampError, checkStamped, fingerprintOf, main, releaseInputs, stampBuild } from "./license-stamp.ts";

const REAL = new URL("../../kernel/src/license/build.ts", import.meta.url);
const key = ed25519Pair().pub;
const LICENSE_URL = "https://license.example";

test("a stamped build file is a release with Vyre's key, and the dev flag is refused by it", async () => {
  const dir = mkdtempSync(join(tmpdir(), "stamp-"));
  const file = join(dir, "build.ts");
  writeFileSync(file, stampBuild(readFileSync(REAL, "utf8"), key, LICENSE_URL));
  const stamped = (await import(pathToFileURL(file).href)) as { BUILD: { kind: string; vyreKey: string; licenseUrl: string } };
  assert.deepEqual({ ...stamped.BUILD }, { kind: "release", vyreKey: key, licenseUrl: LICENSE_URL });
  const rows = new Map<string, string>();
  const kv = { get: (k: string) => rows.get(k) ?? null, set: (k: string, v: string) => void rows.set(k, v) };
  assert.throws(
    () => createLicenseKeeper({ kv, rootKey: "r".repeat(32), clock: createTestClock(), build: stamped.BUILD as never, devFlag: true }),
    DevModeRefused,
  );
});

test("a build file with Windows line endings is stamped too, once, and passes the release check", () => {
  const lf = readFileSync(REAL, "utf8");
  const crlf = lf.replaceAll("\n", "\r\n");
  const stamped = stampBuild(crlf, key, LICENSE_URL);
  assert.equal(stamped, stampBuild(lf, key, LICENSE_URL).replaceAll("\n", "\r\n"), "the same release, with the endings it came with");
  assert.equal(checkStamped(stamped, fingerprintOf(key)), true);
  assert.throws(() => stampBuild(stamped, key, LICENSE_URL), StampError, "not twice");
  assert.throws(() => stampBuild(crlf + crlf, key, LICENSE_URL), StampError, "not when it is there twice");
});

test("git writes every text file with the same line endings on Windows, and leaves the signed updater files alone", () => {
  const root = fileURLToPath(new URL("../..", import.meta.url));
  const attr = (file: string) => spawnSync("git", ["check-attr", "text", "eol", "--", file], { cwd: root, encoding: "utf8" }).stdout;
  for (const f of ["kernel/src/license/build.ts", "docs/frozen/agent-tools.md", "generated/any.ts"]) assert.match(attr(f), /eol: lf/, f);
  assert.match(attr("apps/desktop/src-tauri/fixtures/updater/any.sig"), /text: unset/);
});

test("a missing or malformed key stamps nothing", () => {
  const src = readFileSync(REAL, "utf8");
  for (const bad of [undefined, "", "short", "!".repeat(43), key + "x"]) assert.throws(() => stampBuild(src, bad, LICENSE_URL), StampError, String(bad));
});

test("a release build with no service address, or a bad one, cannot be built", () => {
  const src = readFileSync(REAL, "utf8");
  for (const bad of [undefined, "", "http://license.example", "license.example", "https://x y"]) assert.throws(() => stampBuild(src, key, bad), StampError, String(bad));
  assert.equal(main([join(mkdtempSync(join(tmpdir(), "stamp-")), "nope.ts")], { VYRE_LICENSE_PUBKEY: key }), 1);
});

test("a file that is not in development form is not stamped, so it cannot be stamped twice or half way", () => {
  const once = stampBuild(readFileSync(REAL, "utf8"), key, LICENSE_URL);
  assert.throws(() => stampBuild(once, key, LICENSE_URL), StampError);
  assert.throws(() => stampBuild("export const BUILD = {};", key, LICENSE_URL), StampError);
});

test("the command line stamps the file named, and fails without the key", () => {
  const dir = mkdtempSync(join(tmpdir(), "stamp-"));
  const file = join(dir, "build.ts");
  writeFileSync(file, readFileSync(REAL, "utf8"));
  const quiet = console.error;
  console.error = () => undefined;
  try {
    assert.equal(main([file], {}), 1);
    assert.equal(readFileSync(file, "utf8"), readFileSync(REAL, "utf8"), "nothing was changed");
    assert.equal(main([], {}), 2);
    assert.equal(main([file], { VYRE_LICENSE_PUBKEY: key, VYRE_LICENSE_URL: LICENSE_URL }), 0);
  } finally {
    console.error = quiet;
  }
  assert.match(readFileSync(file, "utf8"), /kind: "release"/);
});

test("the release check fails an unstamped build and passes a stamped one", () => {
  const dir = mkdtempSync(join(tmpdir(), "stamp-"));
  const file = join(dir, "build.ts");
  const quiet = console.error;
  console.error = () => undefined;
  try {
    writeFileSync(file, readFileSync(REAL, "utf8"));
    assert.equal(main(["--check", file], {}), 1, "the development form");
    assert.equal(main(["--check"], {}), 1, "no file");
    writeFileSync(file, stampBuild(readFileSync(REAL, "utf8"), key, LICENSE_URL));
    assert.equal(main(["--check", file], { VYRE_LICENSE_PUBKEY_FINGERPRINT: fingerprintOf(key) }), 0);
    assert.equal(main(["--check", file], {}), 1, "no fingerprint given to the release job");
    assert.equal(main(["--check", file], { VYRE_LICENSE_PUBKEY_FINGERPRINT: fingerprintOf(ed25519Pair().pub) }), 1, "the key in the build is not the one the release job was given");
  } finally {
    console.error = quiet;
  }
});

test("the release check refuses a file that says release but has no real key or address", () => {
  const dir = mkdtempSync(join(tmpdir(), "stamp-"));
  const file = join(dir, "build.ts");
  const quiet = console.error;
  console.error = () => undefined;
  try {
    for (const [k, u] of [["", ""], ["short", "https://license.example"], [key, ""], [key, "http://license.example"], ["", "https://license.example"]]) {
      writeFileSync(file, `export const BUILD = {\n  kind: "release",\n  vyreKey: "${k}",\n  licenseUrl: "${u}",\n};\n`);
      assert.equal(main(["--check", file], {}), 1, `${k} ${u}`);
    }
  } finally {
    console.error = quiet;
  }
});

test("a real release stops when the key, the address or the key's fingerprint is missing or does not match", () => {
  const good = { VYRE_LICENSE_PUBKEY: key, VYRE_LICENSE_URL: LICENSE_URL, VYRE_LICENSE_PUBKEY_FINGERPRINT: fingerprintOf(key) };
  assert.deepEqual(releaseInputs(good, false), { pubkey: key, url: LICENSE_URL, fingerprint: fingerprintOf(key), throwaway: false });
  for (const name of Object.keys(good)) assert.throws(() => releaseInputs({ ...good, [name]: "" }, false), StampError, name);
  assert.throws(() => releaseInputs({}, false), StampError);
  assert.throws(() => releaseInputs({ ...good, VYRE_LICENSE_PUBKEY_FINGERPRINT: fingerprintOf(ed25519Pair().pub) }, false), StampError);
  assert.throws(() => releaseInputs({ ...good, VYRE_LICENSE_URL: "http://license.example" }, false), StampError);
});

test("a practice run with nothing set gets a throwaway key and an address that answers nobody; half set stops", () => {
  const a = releaseInputs({}, true);
  assert.equal(a.throwaway, true);
  assert.equal(a.fingerprint, fingerprintOf(a.pubkey));
  assert.equal(a.url, "https://license.invalid");
  assert.notEqual(releaseInputs({}, true).pubkey, a.pubkey);
  assert.throws(() => releaseInputs({ VYRE_LICENSE_URL: LICENSE_URL }, true), StampError);
});

test("--inputs prints the three values for the later jobs, and fails a real release with nothing set", () => {
  const out: string[] = [];
  const log = console.log;
  const quiet = console.error;
  console.log = (l: string) => void out.push(l);
  console.error = () => undefined;
  try {
    assert.equal(main(["--inputs"], {}), 1);
    assert.deepEqual(out, [], "nothing is handed on");
    assert.equal(main(["--inputs"], { VYRE_LICENSE_PUBKEY: key, VYRE_LICENSE_URL: LICENSE_URL, VYRE_LICENSE_PUBKEY_FINGERPRINT: fingerprintOf(key) }), 0);
  } finally {
    console.log = log;
    console.error = quiet;
  }
  assert.deepEqual(out.join("\n").split("\n"), [`pubkey=${key}`, `url=${LICENSE_URL}`, `fingerprint=${fingerprintOf(key)}`]);
});

test("run as a command from a folder with a space in its name, it still runs (a check that silently does nothing would pass)", () => {
  const dir = join(mkdtempSync(join(tmpdir(), "stamp-")), "a folder");
  mkdirSync(dir);
  const script = join(dir, "license-stamp.ts");
  copyFileSync(fileURLToPath(new URL("./license-stamp.ts", import.meta.url)), script);
  const r = spawnSync(process.execPath, [script], { encoding: "utf8" });
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /usage/);
});
