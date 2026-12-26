import { test } from "node:test";
import assert from "node:assert/strict";
import { plainJob } from "./job-line.ts";

test("a job line is plain words with no full stop at its end, and a short word with a mark does not end a sentence", () => {
  assert.equal(plainJob('  "Keeps the books." '), "Keeps the books");
  assert.equal(plainJob("Books visits for Mr. Shah, e.g. Boiler checks."), "Books visits for Mr. Shah, e.g. Boiler checks");
  assert.equal(plainJob("Use when you need a hand to chase rent!"), "Helps to chase rent");
  assert.equal(plainJob("Use for..."), "");
  assert.equal(plainJob("Users ask it about the lease"), "Users ask it about the lease");
});
