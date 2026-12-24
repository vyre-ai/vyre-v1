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
