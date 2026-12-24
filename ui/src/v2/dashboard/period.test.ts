import test from "node:test";
import assert from "node:assert/strict";
import { againstName, comparedSpan, daysIn, periodName, span, spanName, todayIn } from "../../../../lib/period.ts";
import type { PeriodKey } from "../../../../lib/period.ts";

test("an unfinished month is compared with the same days of the month before", () => {
  assert.deepEqual(span("month", "2026-12-22"), { from: "2026-12-01", to: "2026-12-22" });
  assert.deepEqual(comparedSpan("month", "2026-12-22", "before"), { from: "2026-11-01", to: "2026-11-22" });
  assert.equal(againstName("month", "2026-12-22", "before"), "November");
});

test("a shorter month before still gives the same number of days, and none of them twice", () => {
  const before = comparedSpan("month", "2026-03-30", "before");
  assert.deepEqual(before, { from: "2026-01-30", to: "2026-02-28" });
  assert.equal(daysIn(before), 30);
});

test("every period and comparison covers the same number of days and ends before the period starts", () => {
  const keys: PeriodKey[] = ["week", "month", "last", "quarter", "year", "m:1", "m:11"];
  for (const today of ["2026-01-01", "2026-03-31", "2026-05-31", "2026-12-22", "2027-03-01", "2028-02-29"])
    for (const key of keys)
      for (const against of ["before", "lastyear"] as const) {
        const now = span(key, today);
        const was = comparedSpan(key, today, against);
        assert.equal(daysIn(was), daysIn(now), `${key} ${today} ${against}`);
        assert.ok(was.to < now.from, `${key} ${today} ${against}`);
      }
});

test("weeks start on Monday, and a month that has not come means last year's", () => {
  assert.deepEqual(span("week", "2026-12-22"), { from: "2026-12-21", to: "2026-12-22" });
  assert.deepEqual(comparedSpan("week", "2026-12-22", "before"), { from: "2026-12-14", to: "2026-12-15" });
  assert.deepEqual(span("m:11", "2026-03-10"), { from: "2025-12-01", to: "2025-12-31" });
  assert.equal(periodName("m:11", "2026-03-10"), "December 2025");
  assert.deepEqual(span("last", "2026-01-15"), { from: "2025-12-01", to: "2025-12-31" });
});

test("days read in plain words, with the year only when it is not this one", () => {
  assert.equal(spanName({ from: "2026-12-01", to: "2026-12-22" }, "2026-12-22"), "1 to 22 December");
  assert.equal(spanName({ from: "2025-11-28", to: "2025-12-04" }, "2026-01-10"), "28 November to 4 December 2025");
});

test("today is the company's day, not London's", () => {
  const at = Date.parse("2026-11-30T20:00:00Z");
  assert.equal(todayIn("Asia/Bangkok", at), "2026-12-01");
  assert.equal(todayIn("UTC", at), "2026-11-30");
});
