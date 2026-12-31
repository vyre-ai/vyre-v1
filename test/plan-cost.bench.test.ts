// The measuring tool itself, with the stand-in model: ten jobs run and each gets its figures, and the table says when a job is no longer done.
import test from "node:test";
import assert from "node:assert/strict";
import { JOBS, measure, table } from "./plan-cost.benchmark.ts";

test("ten jobs run, are checked and are timed", { timeout: 120_000 }, async () => {
  const jobs = await measure(false);
  assert.deepEqual(jobs.map((j) => j.id).sort(), [...JOBS].sort());
  assert.deepEqual(jobs.filter((j) => !j.right).map((j) => `${j.id}: ${j.why}`), []);
  assert.deepEqual(jobs.filter((j) => j.totalMs === undefined).map((j) => j.id), []);
});

test("the table puts an earlier run beside this one and names a job that got worse", () => {
  const job = { id: "rec-email", right: true, tokensIn: 1000, fromCache: 600, tokensOut: 100, totalMs: 2000 };
  const better = table([{ ...job, tokensIn: 450 }], [job]);
  assert.match(better, /rec-email +yes +450 /);
  assert.match(better, /-50%/);
  assert.doesNotMatch(better, /WORSE/);
  assert.match(table([{ ...job, right: false }], [job]), /WORSE: done right before and not now: rec-email/);
});
