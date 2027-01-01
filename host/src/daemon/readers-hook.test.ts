import assert from "node:assert/strict";
import { test } from "node:test";
import { readersHook } from "./lands-on.ts";

test("a check-in is counted to the goal\x27s people, a Forum post to the Forum\x27s", () => {
  assert.equal(readersHook("goals.report"), "goals.readers");
  assert.equal(readersHook("forum.post"), "forum.readers");
});
