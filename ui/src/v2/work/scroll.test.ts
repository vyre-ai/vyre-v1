// Scrolling from far moves the picture at once, and only on a page that has been seen to follow the wheel.
import assert from "node:assert/strict";
import test from "node:test";
import { createScrollAhead, GIVE_UP_MS } from "./scroll.ts";
import { createTestClock } from "../clock.ts";

const world = () => {
  const clock = createTestClock();
  const moves: number[] = [];
  const s = createScrollAhead((ahead) => void moves.push(ahead), () => 500, clock.later);
  const picture = (y: number): void => {
    s.at(y);
    s.drawn();
  };
  return { s, moves, picture, wait: (ms: number) => clock.advance(ms) };
};

test("once the page has followed the wheel, the picture moves at once and settles when the real one arrives", () => {
  const { s, moves, picture, wait } = world();
  picture(0);
  s.wheel(100);
  assert.deepEqual(moves, []);
  picture(100);
  wait(GIVE_UP_MS);
  s.wheel(100);
  s.wheel(100);
  assert.deepEqual(moves, [100, 200]);
  picture(200);
  assert.equal(moves.at(-1), 100);
  picture(300);
  assert.equal(moves.at(-1), 0);
});

test("a box that scrolls by itself is moved once at most, then left alone", () => {
  const { s, moves, picture, wait } = world();
  picture(0);
  s.wheel(100);
  picture(100);
  wait(GIVE_UP_MS);
  s.wheel(100);
  wait(GIVE_UP_MS / 2);
  s.wheel(100);
  wait(GIVE_UP_MS / 2);
  assert.deepEqual(moves, [100, 200, 0]);
  s.wheel(100);
  assert.deepEqual(moves, [100, 200, 0]);
});

test("above the top nothing moves, far ahead is held back, and another page starts over", () => {
  const { s, moves, picture, wait } = world();
  picture(0);
  s.wheel(100);
  picture(100);
  wait(GIVE_UP_MS);
  s.wheel(-5000);
  assert.deepEqual(moves, [-100]);
  s.wheel(9000);
  assert.equal(moves.at(-1), 500);
  s.reset();
  assert.equal(moves.at(-1), 0);
  s.wheel(100);
  assert.equal(moves.at(-1), 0);
});

test("a picture slower than the wait still counts, so a slow line is not given up on for good", () => {
  const { s, moves, picture, wait } = world();
  picture(0);
  s.wheel(100);
  wait(GIVE_UP_MS);
  picture(100);
  s.wheel(100);
  assert.deepEqual(moves, [100]);
});
