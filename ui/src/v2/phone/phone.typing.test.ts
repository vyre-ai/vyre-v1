// Typing on the phone while the screen redraws under it.
import assert from "node:assert/strict";
import test from "node:test";
import { caretAfter, redrawGate } from "./typing.ts";

test("words put back in front of what you typed leave your cursor at the end of your own words", () => {
  assert.equal(caretAfter(" more", "first words  more", 5), 17);
  assert.equal(caretAfter("", "first words", 0), 11);
  assert.equal(caretAfter("same", "same", 2), 2);
});

test("nothing redraws while a word is being picked, and it happens once the word is in", () => {
  const seen: string[] = [];
  const g = redrawGate(() => seen.push("draw"));
  g.start();
  assert.equal(g.wait(), true);
  g.after(() => seen.push("put back"));
  assert.deepEqual(seen, []);
  g.end();
  assert.deepEqual(seen, ["put back", "draw"]);
  assert.equal(g.wait(), false);
});
