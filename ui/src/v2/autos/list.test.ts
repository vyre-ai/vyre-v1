// A row says when something did not run: planned times that passed, and runs that keep failing.
import assert from "node:assert/strict";
import { test } from "node:test";
import { listHtml } from "./list.ts";
import type { Auto } from "./queries.ts";

const auto = (id: string, more: Partial<Auto> = {}): Auto => ({ id, name: id, ownerId: "p1", status: "on", when: "Every day at 09:00", does: "", usesAi: false, next: [], last: "succeeded", ...more });
const text = (rows: Auto[]): string => listHtml(rows, [], new Map(), new Set(), rows.length, 0).replace(/<[^>]+>/g, "");

test("planned times that passed are counted on the row, with why", () => {
  const t = text([auto("a", { missed: { count: 3, why: "it could not be started" } })]);
  assert.match(t, /Missed 3 times: it could not be started\./);
  assert.match(t, /1 missed a planned time\./);
  assert.doesNotMatch(t, /Nothing stopped/);
  assert.match(text([auto("a", { missed: { count: 1, why: "Vyre was not running" } })]), /Missed once: Vyre was not running\./);
});

test("a time that cannot be read has no count", () => {
  assert.match(text([auto("a", { missed: { count: 0, why: "its time or time zone is not valid" } })]), /Cannot run: its time or time zone is not valid\./);
});

test("failures in a row are counted from the second", () => {
  assert.match(text([auto("a", { last: "failed", failedInRow: 3 })]), /Failed 3 times in a row\./);
  assert.match(text([auto("a", { last: "failed", failedInRow: 1 })]), /Stopped last time\./);
});

test("one that did not run is never behind the more button", () => {
  const rows = [..."abcdef"].map((i) => auto(i));
  rows.push(auto("zz", { missed: { count: 2, why: "x" } }));
  assert.match(text(rows), /Missed 2 times/);
});

test("switched off, nothing is said", () => {
  assert.doesNotMatch(text([auto("a", { status: "off", failedInRow: 4, missed: { count: 2, why: "x" } })]), /Missed|Failed/);
});
