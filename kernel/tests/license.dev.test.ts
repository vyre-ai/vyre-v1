// Slice 5: development mode runs without a license; a release build refuses the flag.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createTestClock } from "../src/clock/index.ts";
import { BUILD } from "../src/license/build.ts";
import { DEV_FLAG_ENV, DevModeRefused, devFlagFrom, devModeFor, isRelease } from "../src/license/dev.ts";
import type { BuildInfo } from "../src/license/dev.ts";
import { createLicenseKeeper } from "../src/license/keeper.ts";
import type { LicenseNotice } from "../src/license/keeper.ts";
import type { KeyValue } from "../src/license/keys.ts";

const DEV: BuildInfo = { kind: "development", vyreKey: "" };
const RELEASE: BuildInfo = { kind: "release", vyreKey: "k".repeat(43) };
const WORK = { cap: "notes.create", effects: "write" } as const;
const READ = { cap: "notes.list", effects: "read" } as const;

const keeperFor = (build: BuildInfo, devFlag: boolean) => {
  const rows = new Map<string, string>();
  const kv: KeyValue = { get: (k) => rows.get(k) ?? null, set: (k, v) => void rows.set(k, v) };
  const notices: LicenseNotice[] = [];
  const keeper = createLicenseKeeper({ kv, rootKey: "r".repeat(32), clock: createTestClock(), build, devFlag, notify: (n) => void notices.push(n) });
  return { keeper, notices };
};

test("a development build with the flag runs without a license, says so, and raises no notice", () => {
  const { keeper, notices } = keeperFor(DEV, true);
  assert.equal(keeper.gate(WORK).ok, true);
  assert.equal(keeper.gate({ cap: "mail.send", effects: "outward" }).ok, true);
  assert.equal(keeper.status().state, "dev");
  assert.match(keeper.status().notice ?? "", /development mode, without a license/);
  assert.deepEqual(notices, []);
});

test("a development build without the flag still needs a license: the flag is the only way in", () => {
  const { keeper } = keeperFor(DEV, false);
  assert.equal(keeper.gate(WORK).ok, false);
  assert.equal(keeper.gate(READ).ok, true);
  assert.equal(keeper.status().state, "none");
});

test("a release build refuses the flag at start, in plain words, instead of ignoring it", () => {
  assert.throws(() => keeperFor(RELEASE, true), (e: unknown) => e instanceof DevModeRefused && /release build/.test(e.message) && /license code/.test(e.message));
  assert.throws(() => devModeFor(true, RELEASE), DevModeRefused);
});

test("a build is a release if it says so or carries Vyre's key, either one alone", () => {
  assert.equal(isRelease(DEV), false);
  assert.equal(isRelease({ kind: "release", vyreKey: "" }), true, "stamped kind, key lost");
  assert.equal(isRelease({ kind: "development", vyreKey: "k".repeat(43) }), true, "key present, kind not stamped");
  assert.equal(isRelease({ kind: "development", vyreKey: "", licenseUrl: "https://license.example" }), true, "address present, nothing else stamped");
  assert.throws(() => devModeFor(true, { kind: "release", vyreKey: "" }), DevModeRefused);
  assert.throws(() => devModeFor(true, { kind: "development", vyreKey: "k".repeat(43) }), DevModeRefused);
  assert.equal(devModeFor(false, RELEASE), false, "no flag, no refusal");
});

test("a release build with no flag works as a licensed product: no license, no work", () => {
  const { keeper } = keeperFor(RELEASE, false);
  assert.equal(keeper.gate(WORK).ok, false);
  assert.equal(keeper.gate(READ).ok, true);
});

test("only the exact value 1 turns the flag on", () => {
  assert.equal(devFlagFrom({ [DEV_FLAG_ENV]: "1" }), true);
  for (const v of ["", "0", "true", "yes", "11", " 1", undefined]) assert.equal(devFlagFrom({ [DEV_FLAG_ENV]: v }), false, String(v));
  assert.equal(devFlagFrom({}), false);
});

test("what is committed is the development build with no key: the real key is never in the repository", () => {
  assert.deepEqual({ ...BUILD }, { kind: "development", vyreKey: "", licenseUrl: "" });
  const src = readFileSync(new URL("../src/license/build.ts", import.meta.url), "utf8");
  assert.equal(/[A-Za-z0-9_-]{43}/.test(src.split("\n").filter((l) => !l.trim().startsWith("//")).join("\n")), false);
});
