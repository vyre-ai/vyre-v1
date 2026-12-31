import { test } from "node:test";
import assert from "node:assert/strict";
import { why } from "./why.ts";

test("a programming error or the browser\x27s own error is never shown to a person", () => {
  assert.equal(why(new TypeError("Cannot read properties of undefined (reading \x27id\x27)")), "That did not work.");
  assert.equal(why(new DOMException("The operation was aborted.", "AbortError"), "Not saved."), "Not saved.");
  assert.equal(why(new Error("That name is taken.")), "That name is taken.");
  assert.equal(why(Object.assign(new TypeError("x is not a function"), { sentence: "The file is too big." })), "The file is too big.");
});
