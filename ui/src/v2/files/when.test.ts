// When a file changed, in the few words its row has room for. Days are the days on this device, not days in London.
import test from "node:test";
import assert from "node:assert/strict";
import { when } from "./view.ts";

process.env.TZ = "Asia/Bangkok";
const at = (day: number, hour: number): number => new Date(2026, 11, day, hour).getTime();

test("a date is the day it was here, also in the hours when London is still on the day before", () => {
  assert.equal(when(at(3, 2), at(17, 12)), "3 December");
});

test("yesterday is the day before this one, and two days ago is its date", () => {
  assert.equal(when(at(16, 9), at(17, 12)), "Yesterday");
  assert.equal(when(at(15, 13), at(17, 12)), "15 December");
});

test("within the day it counts minutes and hours", () => {
  assert.equal(when(at(17, 12), at(17, 12)), "Just now");
  assert.equal(when(at(17, 9), at(17, 12)), "3 h ago");
});
