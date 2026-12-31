// What the command says and rewrites after the list checks ran (scripts/new-action.ts).
// @reads /scripts/new-action.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { existsSync } from "node:fs";
import { LISTS, countFixes, nextSteps } from "./new-action-read.ts";

const count = `FAIL modules/x/tests/live.test.ts 12 ms
✖ the module serves what it says
  AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:
  21 !== 20
      at TestContext.<anonymous> (file:///r/modules/x/tests/live.test.ts:13:10) {
    actual: 21,
    expected: 20,
  }
`;

test("a count of actions that no longer fits is rewritten at its own line", () => {
  assert.deepEqual(countFixes(count, "/r/"), [{ file: "modules/x/tests/live.test.ts", line: 13, from: 20, to: 21 }]);
});

test("a failing list says what to decide and where, once", () => {
  const out = "FAIL test/words-answered.test.ts 3 ms\n  AssertionError [ERR_ASSERTION]: decide\nFAIL test/words-answered.test.ts 3 ms\n";
  const steps = nextSteps(out);
  assert.equal(steps.length, 1);
  assert.match(steps[0]!, /carry words.*words-answered\.ts.*words-let-through\.ts/s);
});

test("a failing list nobody described is still named, never passed over", () => {
  assert.match(nextSteps("FAIL test/other.test.ts 3 ms\n")[0]!, /test\/other\.test\.ts/);
});

test("every list it checks is still there, so a renamed one is not passed over", () => {
  assert.deepEqual(LISTS.filter((f) => !existsSync(new URL(`../${f}`, import.meta.url))), []);
});
