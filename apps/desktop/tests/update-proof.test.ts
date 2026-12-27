// The Windows update proof's look at the first start over the shipped app's profile (src-tauri/ci/update-proof.ts): only what the page reports after the earlier service worker's removal counts.
// The log lines are the ones the shell prints; the clock is the test's own.
import test from "node:test";
import assert from "node:assert/strict";
import { reportsAfterRemoval, waitDrawnAfterRemoval } from "../src-tauri/ci/update-proof.ts";

const REMOVED =
  "vyre-desktop: page serviceworker: removed 1 service worker(s) an earlier version registered; loading again\n";
const rendered = (n: number): string => `vyre-desktop: page rendered: ${n} chars at http://tauri.localhost/v2\n`;

/** A log that gets its lines at set times, read by a wait whose sleeps only move the clock. */
function timed(lines: [number, string][]) {
  let at = 0;
  return {
    read: (): string =>
      lines
        .filter(([t]) => t <= at)
        .map(([, l]) => l)
        .join(""),
    clock: {
      now: (): number => at,
      sleep: async (ms: number): Promise<void> => {
        at += ms;
      },
    },
  };
}

test("a removal reported twice (the reloaded page still saw the worker): the drawing after the last one counts", () => {
  // the log of the 2.0.1-beta.7 run, which drew 132 characters and was called blank
  const log = `${REMOVED}${REMOVED}vyre-desktop: sidecar ready at http://127.0.0.1:52644\n${rendered(132)}`;
  assert.deepEqual(reportsAfterRemoval(log), [132]);
});

test("a drawing from before the removal does not end the wait; one 20 s after it does", async () => {
  const t = timed([
    [0, rendered(132)],
    [0, REMOVED],
    [20_000, rendered(132)],
  ]);
  assert.equal(await waitDrawnAfterRemoval(t.read, 60_000, t.clock), true);
  assert.equal(t.clock.now(), 20_000);
  assert.deepEqual(reportsAfterRemoval(t.read()), [132]);
});

test("a page that stays empty after the removal fails, after the whole 60 s", async () => {
  for (const after of ["", rendered(0)]) {
    const t = timed([
      [0, rendered(132)],
      [0, REMOVED],
      [2_000, after],
    ]);
    assert.equal(await waitDrawnAfterRemoval(t.read, 60_000, t.clock), false);
    assert.equal(t.clock.now(), 60_000);
  }
});

test("with no removal in the log, nothing counts as drawn after it", async () => {
  const t = timed([[0, rendered(132)]]);
  assert.deepEqual(reportsAfterRemoval(t.read()), []);
  assert.equal(await waitDrawnAfterRemoval(t.read, 1_000, t.clock), false);
});
