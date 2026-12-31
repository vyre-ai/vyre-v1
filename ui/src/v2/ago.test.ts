// How long ago, in the few words a row has room for. Days are the days on this device, not days in London.
import test from "node:test";
import assert from "node:assert/strict";
import { ago } from "./ago.ts";

process.env.TZ = "Asia/Bangkok";
const at = (day: number, hour: number, minute = 0, year = 2026): number => new Date(year, 11, day, hour, minute).getTime();
const NOW = at(17, 12);
const both = (then: number): [string, string] => [ago(then, NOW), ago(then, NOW, { short: true })];

test("within the day it counts minutes and hours, and the short form drops the word ago", () => {
  assert.deepEqual(both(NOW), ["Just now", "Now"]);
  assert.deepEqual(both(at(17, 11, 55)), ["5 min ago", "5 min"]);
  assert.deepEqual(both(at(17, 9)), ["3 h ago", "3 h"]);
});

test("yesterday is the day before this one, and two days ago is its date", () => {
  assert.deepEqual(both(at(16, 9)), ["Yesterday", "Yesterday"]);
  assert.deepEqual(both(at(15, 13)), ["15 Dec", "15 Dec"]);
});

test("a date is the day it was here, also in the hours when London is still on the day before", () => {
  assert.equal(ago(at(3, 2), NOW), "3 Dec");
});

test("another year is named", () => {
  assert.equal(ago(at(3, 12, 0, 2025), NOW), "3 Dec 2025");
});
