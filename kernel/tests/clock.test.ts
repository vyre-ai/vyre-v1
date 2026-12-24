// K10: one clock. The test clock never waits; the real clock reads the system.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestClock, realClock, TEST_CLOCK_START } from "../src/clock/index.ts";

test("the test clock starts where it is told and only moves when moved", () => {
  const c = createTestClock(5);
  assert.equal(c.now(), 5);
  assert.equal(c.advance(1000), 1005);
  assert.equal(c.now(), 1005);
  assert.equal(createTestClock().now(), TEST_CLOCK_START);
  assert.throws(() => c.advance(-1), RangeError);
});

test("timers fire in due order, each seeing its own due time, and not before", () => {
  const c = createTestClock(0);
  const seen: string[] = [];
  c.setTimer(300, () => seen.push(`c@${c.now()}`));
  c.setTimer(100, () => seen.push(`a@${c.now()}`));
  c.setTimer(100, () => seen.push(`b@${c.now()}`));
  c.advance(99);
  assert.deepEqual(seen, []);
  c.advance(1000);
  assert.deepEqual(seen, ["a@100", "b@100", "c@300"]);
  assert.equal(c.now(), 1099);
  assert.equal(c.pending(), 0);
});

test("a timer set by a timer that falls inside the same advance also fires", () => {
  const c = createTestClock(0);
  const seen: number[] = [];
  c.setTimer(10, () => c.setTimer(10, () => seen.push(c.now())));
  c.advance(100);
  assert.deepEqual(seen, [20]);
});

test("cancel stops a timer; an interval counts from its last due time and a month of them runs at once", () => {
  const c = createTestClock(0);
  let a = 0;
  let n = 0;
  c.setTimer(10, () => a++).cancel();
  const every = c.setEvery(60_000, () => n++);
  c.advance(30 * 24 * 60 * 60_000);
  assert.equal(a, 0);
  assert.equal(n, 30 * 24 * 60);
  every.cancel();
  assert.equal(c.pending(), 0);
});

test("sleep resolves when the clock passes it, with no real wait", async () => {
  const c = createTestClock(0);
  let woke = false;
  const p = c.sleep(8 * 3600_000).then(() => (woke = true));
  await c.advanceAsync(8 * 3600_000 - 1);
  assert.equal(woke, false);
  await c.advanceAsync(1);
  await p;
  assert.equal(woke, true);
});

test("advanceAsync lets an awaiting loop take each step before the next timer", async () => {
  const c = createTestClock(0);
  const log: number[] = [];
  const worker = (async () => {
    for (let i = 0; i < 3; i++) {
      await c.sleep(1000);
      log.push(c.now());
    }
  })();
  await c.advanceAsync(10_000);
  await worker;
  assert.deepEqual(log, [1000, 2000, 3000]);
});

test("set moves forward firing timers, and back without firing", () => {
  const c = createTestClock(100);
  let n = 0;
  c.setTimer(50, () => n++);
  c.set(50);
  assert.equal(c.now(), 50);
  assert.equal(n, 0);
  c.set(500);
  assert.equal(n, 1);
});

test("the real clock reads the system and its timers work", async () => {
  const before = Date.now();
  assert.ok(realClock.now() >= before);
  let hit = false;
  realClock.setTimer(0, () => (hit = true));
  await realClock.sleep(5);
  assert.equal(hit, true);
  let k = 0;
  const t = realClock.setEvery(1, () => k++);
  await realClock.sleep(20);
  t.cancel();
  assert.ok(k >= 1);
});
