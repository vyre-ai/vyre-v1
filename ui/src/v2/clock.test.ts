// The test clock: time moves only when told, and what falls due runs in order at its own time.
import test from "node:test";
import assert from "node:assert/strict";
import { TEST_START, createTestClock } from "./clock.ts";

test("time stands still until advanced, and starts on the prototype's day", () => {
  const c = createTestClock();
  assert.equal(c.now(), TEST_START);
  assert.equal(new Date(TEST_START).toISOString(), "2026-12-17T09:00:00.000Z");
});

test("later runs in time order, each at its own time, and a callback may schedule more", () => {
  const c = createTestClock(1000);
  const seen: [string, number][] = [];
  c.later(300, () => seen.push(["b", c.now()]));
  c.later(100, () => {
    seen.push(["a", c.now()]);
    c.later(50, () => seen.push(["a2", c.now()]));
  });
  c.advance(500);
  assert.deepEqual(seen, [
    ["a", 1100],
    ["a2", 1150],
    ["b", 1300],
  ]);
  assert.equal(c.now(), 1500);
  assert.equal(c.pending(), 0);
});

test("a cancelled later never runs, and one past the end waits", () => {
  const c = createTestClock(0);
  let ran = 0;
  const off = c.later(10, () => ran++);
  c.later(1000, () => ran++);
  off();
  c.advance(100);
  assert.equal(ran, 0);
  assert.equal(c.pending(), 1);
  c.advance(900);
  assert.equal(ran, 1);
});

test("set jumps without running what is due", () => {
  const c = createTestClock(0);
  let ran = false;
  c.later(10, () => (ran = true));
  c.set(500);
  assert.equal(ran, false);
  c.advance(0);
  assert.equal(ran, true);
});
