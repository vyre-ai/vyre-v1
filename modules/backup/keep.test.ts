import test from "node:test";
import assert from "node:assert/strict";
import { keptByAge } from "./keep.ts";

const H = 3_600_000;
const D = 24 * H;
const NOW = 1_800_000_000_000;
const at = (age: number, id: string) => ({ backupId: id, at: NOW - age });

test("the last three stay, even when they are from the same hour", () => {
  const kept = keptByAge([at(1 * H, "a"), at(2 * H, "b"), at(3 * H, "c"), at(4 * H, "d")], NOW);
  assert.deepEqual([...kept].sort(), ["a", "b", "c"]);
});

const sundays = (ids: { backupId: string; at: number }[]) => ids.filter((i) => new Date(i.at).getUTCDay() === 0);

test("a daily backup for two months leaves a week of days and four weeks", () => {
  const items = Array.from({ length: 60 }, (_, i) => at(i * D, `d${i}`));
  const kept = keptByAge(items, NOW);
  // the last seven days, then the last backup of each earlier week of the four
  const older = sundays(items.slice(7)).filter((i) => NOW - i.at <= 28 * D);
  assert.equal(older.length, 3);
  for (const i of [...items.slice(0, 7), ...older]) assert.ok(kept.has(i.backupId), i.backupId);
  assert.ok(kept.size === 7 + 3, String(kept.size));
});

test("run after every backup, as the server does it, the weekly ones live to grow old", () => {
  let have: { backupId: string; at: number }[] = [];
  for (let n = 0; n < 60; n++) {
    const now = NOW + n * D;
    have.push({ backupId: `n${n}`, at: now });
    const kept = keptByAge(have, now);
    have = have.filter((i) => kept.has(i.backupId));
  }
  const oldest = Math.min(...have.map((i) => i.at));
  assert.ok(NOW + 59 * D - oldest >= 20 * D, "the oldest kept is three weeks back or more");
});

test("old backups are not all removed when nothing newer was made", () => {
  const kept = keptByAge([at(90 * D, "x"), at(91 * D, "y")], NOW);
  assert.deepEqual([...kept].sort(), ["x", "y"]);
});
