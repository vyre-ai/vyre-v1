import { test } from "node:test";
import assert from "node:assert/strict";
import { routineWants } from "../lib/hold-routine.ts";

test("the question a person is asked about a one-time alarm says when it runs", () => {
  const now = Date.UTC(2026, 11, 30, 8);
  const words = routineWants({ title: "Call the bank", at: Date.UTC(2026, 11, 31, 9) }, undefined, now, "UTC");
  assert.equal(words, "save a routine that runs once on Thu 31 Dec 9:00 UTC: Call the bank");
});
