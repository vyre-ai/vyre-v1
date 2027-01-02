import { test } from "node:test";
import assert from "node:assert/strict";
import { fdate } from "./format.ts";

test("the short date hides the year of the Space's today and shows any other", () => {
  assert.equal(fdate("2027-03-05", "2027-01-01"), "5 Mar");
  assert.equal(fdate("2026-12-31", "2027-01-01"), "31 Dec 2026");
});
