// The live stream asks the log for as many changes as fit a short pull (sync/src/live/hub.ts nextPullLimit): one pull of 500 changes of rows with a hundred fields held the server for 450 ms.
import test from "node:test";
import assert from "node:assert/strict";
import { PULL_TARGET_MS, nextPullLimit } from "../src/live/hub.ts";

test("a dear change brings the number down at once to what fits the target, and never under the floor", () => {
  assert.equal(nextPullLimit(500, 450, 500, 500), Math.floor(PULL_TARGET_MS / 0.9), "0.9 ms a change: 16 of them fit");
  assert.equal(nextPullLimit(50, 400, 50, 500), 10, "8 ms a change would be 1: the floor is 10");
});

test("a cheap change lets it grow, by at most half again a pull, up to the cap", () => {
  assert.equal(nextPullLimit(50, 1, 50, 500), 75);
  assert.equal(nextPullLimit(300, 1, 300, 500), 450);
  assert.equal(nextPullLimit(400, 1, 400, 500), 500, "the cap");
});

test("a pull that returned nothing leaves the number alone", () => {
  assert.equal(nextPullLimit(37, 0, 0, 500), 37);
});

test("a stream of dear pulls settles where each pull is short, and a cheap one after it climbs back", () => {
  let limit = 50;
  const cost = (n: number, perMs: number): number => n * perMs;
  for (let i = 0; i < 6; i++) limit = nextPullLimit(limit, cost(limit, 0.9), limit, 500);
  assert.ok(limit * 0.9 <= PULL_TARGET_MS + 1, `settled at ${limit}: a pull of it costs ${limit * 0.9} ms`);
  for (let i = 0; i < 12; i++) limit = nextPullLimit(limit, cost(limit, 0.01), limit, 500);
  assert.equal(limit, 500);
});
