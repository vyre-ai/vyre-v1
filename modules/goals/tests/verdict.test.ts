// The word under a goal number is only what its own readings can carry.
import test from "node:test";
import assert from "node:assert/strict";
import { lineAt, verdictOf } from "../handlers/verdict.ts";

const D = 86_400_000;
const g = { target: 100, down: false, startAt: 0, start: 0, deadline: 20 * D };
const at = (...v: number[]) => v.map((value, i) => ({ at: i * D, value }));

test("reached and kept is Holding; reached once is still Improving", () => {
  assert.equal(verdictOf(g, at(50, 80, 101, 103), 3 * D), "Holding");
  assert.equal(verdictOf(g, at(50, 80, 90, 103), 3 * D), "Improving");
});

test("too few days of readings is no verdict", () => {
  assert.equal(verdictOf(g, at(0, 1), D), "Too early to call");
  assert.equal(verdictOf(g, [], 5 * D), "Too early to call");
});

test("ahead of the straight line is On pace", () => {
  assert.equal(verdictOf(g, at(0, 10, 20, 30), 3 * D), "On pace");
});

test("behind the line but fast enough by its latest speed is Improving; not fast enough is Behind", () => {
  assert.equal(verdictOf(g, at(0, 0, 0, 12), 3 * D), "Improving");
  assert.equal(verdictOf(g, at(0, 1, 2, 3), 3 * D), "Behind");
  assert.equal(verdictOf(g, at(5, 5, 5, 5), 3 * D), "Behind");
});

test("less is better: falling is the right way", () => {
  const down = { target: 40, down: true, startAt: 0, start: 71, deadline: 20 * D };
  assert.equal(verdictOf(down, at(71, 70, 66, 63), 3 * D), "On pace");
  assert.equal(verdictOf(down, at(71, 72, 73, 74), 3 * D), "Behind");
});

test("the word is taken where the last reading was, so a number above the drawn line is never Behind later on", () => {
  assert.equal(verdictOf(g, at(0, 10, 20, 30), 12 * D), "On pace", "nine days with no new reading does not move the line under it");
  assert.equal(lineAt(g, 3 * D), 15);
  assert.equal(lineAt(g, -D), 0, "not before the start");
  assert.equal(lineAt(g, 40 * D), 100, "not past the target");
});
