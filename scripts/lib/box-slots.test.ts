import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { takeSlot } from "./box-slots.mjs";

const box = (max: number): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "slots-"));
  fs.writeFileSync(path.join(dir, "max"), String(max));
  return dir;
};
const soon = (p: Promise<unknown>, ms = 120): Promise<unknown> =>
  Promise.race([p.then(() => "in"), new Promise((r) => setTimeout(() => r("waits"), ms))]);

test("no more than the limit run at once, and a freed place goes to the one who waits", async (t) => {
  const dir = box(2);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const a = await takeSlot({ dir, every: 5 });
  await takeSlot({ dir, every: 5 });
  const third = takeSlot({ dir, every: 5 });
  assert.equal(await soon(third), "waits");
  a();
  assert.equal(await soon(third, 2000), "in");
});
test("a place held by a process that is gone is free", async (t) => {
  const dir = box(1);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const dead = spawnSync(process.execPath, ["-e", ""]).pid;
  fs.writeFileSync(path.join(dir, "slot-0"), String(dead));
  assert.equal(await soon(takeSlot({ dir, every: 5 }), 2000), "in");
});
test("where there is no such folder, and for the join, nobody waits", async () => {
  assert.equal(await soon(takeSlot({ dir: "/nowhere/at/all" })), "in");
  assert.equal(await soon(takeSlot({ dir: "off" })), "in");
});
test("a disk that is full while a place is taken leaves nothing behind", async (t) => {
  const dir = box(1);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const full = () => {
    throw Object.assign(new Error("no space left on device"), { code: "ENOSPC" });
  };
  assert.equal(await soon(takeSlot({ dir, every: 5, write: full })), "in", "the test runs all the same");
  assert.deepEqual(fs.readdirSync(dir), ["max"]);
  assert.equal(await soon(takeSlot({ dir, every: 5 }), 2000), "in", "and the next one gets the place");
});
test("an empty place somebody left is free, one that is being taken this moment is not", async (t) => {
  const dir = box(1);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const f = path.join(dir, "slot-0");
  fs.writeFileSync(f, "");
  const next = takeSlot({ dir, every: 5 });
  assert.equal(await soon(next), "waits");
  const before = new Date(fs.statSync(f).mtimeMs - 60_000);
  fs.utimesSync(f, before, before);
  assert.equal(await soon(next, 2000), "in");
});

test("a test file that starts a run of its own does not stand in line behind the run that started it", () => {
  const dir = box(1);
  const env: NodeJS.ProcessEnv = { ...process.env, VYRE_TEST_SLOTS: dir };
  delete env.NODE_TEST_CONTEXT;
  delete env.NODE_OPTIONS;
  const repo = path.join(import.meta.dirname, "..", "..");
  // the marker test starts both runners itself; with one place, the outer run holds it
  const r = spawnSync(process.execPath, [path.join(repo, "scripts/test-run.mjs"), "--no-cache", "--files", "scripts/test-runners-marker.test.ts"], { cwd: repo, env, encoding: "utf8", timeout: 90_000 }); // long for a busy box: the fault this catches never ends
  fs.rmSync(dir, { recursive: true, force: true });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});
