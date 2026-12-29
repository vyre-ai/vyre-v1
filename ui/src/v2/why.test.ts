// One way to word a failure, for every screen that says one.
import test from "node:test";
import assert from "node:assert/strict";
import { why } from "./why.ts";

test("the product's sentence comes first, then the error's own words, then the words the screen gave", () => {
  assert.equal(why(Object.assign(new Error("e_42"), { sentence: "Only the owner can do that." })), "Only the owner can do that.");
  assert.equal(why(new Error("That name is taken.")), "That name is taken.");
  assert.equal(why("nothing to read"), "That did not work.");
  assert.equal(why(null, "It did not go through."), "It did not go through.");
});
