// Where an opened Settings section scrolls to: never with a line cut in half at the top.
import test from "node:test";
import assert from "node:assert/strict";
import { revealAt } from "./parts-icons.ts";

test("a section near the top leaves the page at its top", () => {
  assert.equal(revealAt(150, 12, 746), 0);
});
test("one further down is lined up between two lines", () => {
  assert.equal(revealAt(520, 12, 746), 508);
});
