// Guard: a test file that ran nothing is not a pass, and the list of the ones known to run nothing holds no file that is gone.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { neverRan, notRunList } from "./lib/skips.mjs";

const all = "\u2139 tests 2\n\u2139 pass 0\n\u2139 fail 0\n\u2139 skipped 2\n  \ufe63 a walk # VYRE_APP_DIST is not set\n";

test("a file with every test skipped fails unless it is on the list", () => {
  assert.match(neverRan("x.test.ts", all, new Set(), "linux") ?? "", /none of its tests ran/);
  assert.equal(neverRan("x.test.ts", all, new Set(["x.test.ts"]), "linux"), null);
  assert.equal(neverRan("x.test.ts", all, new Set(), "darwin"), null);
  assert.equal(neverRan("x.test.ts", all.replace("pass 0", "pass 1"), new Set(), "linux"), null);
});

test("every file on test/not-run.txt is there", () => {
  const listed = [...notRunList(fs.readFileSync(new URL("../test/not-run.txt", import.meta.url), "utf8"))];
  assert.deepEqual(listed.filter((f) => !fs.existsSync(new URL("../" + f, import.meta.url))), []);
});
