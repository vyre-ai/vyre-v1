// The wrap secret lives with the machine, not with the Space's data (host/src/seams/machine-key.ts, ruling 87).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { machineKey } from "../src/seams/machine-key.ts";

const tmp = (): string => fs.mkdtempSync(path.join(os.tmpdir(), "mk-"));

test("with no key folder the secret stays in the data folder, mode 600, and is stable", () => {
  const data = tmp();
  const a = machineKey({ dataDir: data, name: "person-wrap.key" });
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.equal(machineKey({ dataDir: data, name: "person-wrap.key" }), a);
  assert.equal(fs.statSync(path.join(data, "person-wrap.key")).mode & 0o777, 0o600);
});

test("with a key folder the secret is there and nowhere in the data folder", () => {
  const data = tmp(),
    keys = path.join(tmp(), "keys");
  const a = machineKey({ dataDir: data, keyDir: keys, name: "person-wrap.key" });
  assert.equal(fs.statSync(path.join(keys, "person-wrap.key")).mode & 0o777, 0o600);
  assert.equal(fs.statSync(keys).mode & 0o777, 0o700);
  assert.deepEqual(fs.readdirSync(data), []);
  assert.equal(machineKey({ dataDir: data, keyDir: keys, name: "person-wrap.key" }), a);
});

test("a secret an earlier release left in the data folder moves to the key folder with the same value", () => {
  const data = tmp(),
    keys = tmp();
  const old = "ab".repeat(32);
  fs.writeFileSync(path.join(data, "person-wrap.key"), `${old}\n`, { mode: 0o600 });
  assert.equal(machineKey({ dataDir: data, keyDir: keys, name: "person-wrap.key" }), old);
  assert.equal(fs.existsSync(path.join(data, "person-wrap.key")), false);
  assert.equal(fs.readFileSync(path.join(keys, "person-wrap.key"), "utf8").trim(), old);
});

test("a data folder copied back later does not win over the key folder, and its copy is removed", () => {
  const data = tmp(),
    keys = tmp();
  const a = machineKey({ dataDir: data, keyDir: keys, name: "person-wrap.key" });
  fs.writeFileSync(path.join(data, "person-wrap.key"), `${"cd".repeat(32)}\n`);
  assert.equal(machineKey({ dataDir: data, keyDir: keys, name: "person-wrap.key" }), a);
  assert.equal(fs.existsSync(path.join(data, "person-wrap.key")), false);
});

test("a key folder that cannot be written throws and never falls back to the data folder", () => {
  const data = tmp(),
    blocker = path.join(tmp(), "file");
  fs.writeFileSync(blocker, "x");
  assert.throws(() => machineKey({ dataDir: data, keyDir: path.join(blocker, "keys"), name: "person-wrap.key" }));
  assert.deepEqual(fs.readdirSync(data), []);
});
