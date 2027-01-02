import { test } from "node:test";
import assert from "node:assert/strict";
import { fdate } from "./format.ts";

test("the short date hides the current year and shows any other", () => {
  const now = new Date(2027, 0, 1);
  assert.equal(fdate("2027-03-05", now), "5 Mar");
  assert.equal(fdate("2026-12-31", now), "31 Dec 2026");
});

test("without a clock it follows today", () => {
  assert.equal(fdate(`${new Date().getFullYear()}-06-15`), "15 Jun");
});
