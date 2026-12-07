// Slow by rule (scripts/lib/slow-list.mjs): a file that boots a daemon, or is heavy by name, runs under the slow cap and never in a 30 s fast shard.
import test from "node:test";
import assert from "node:assert/strict";
import { PATTERN_CAP_SEC, withPatternSlow } from "./slow-list.mjs";

test("a *.heavy.test.* file is slow by rule, like a .live or .booted one, with the slow cap", () => {
  const files = [
    "host/tests/daemon.damaged-cycle.heavy.test.ts",
    "modules/computers/tests/sbrowser.asker.heavy.test.ts",
    "test/x.live.test.ts",
    "test/y.booted.test.ts",
    "lib/plain.test.ts",
  ];
  const slow = withPatternSlow(files, []) as Array<{ file: string; capSec: number }>;
  assert.deepEqual(
    slow.map((e) => e.file).sort(),
    files.slice(0, 4).sort(),
    "everything but the plain test",
  );
  assert.ok(slow.every((e) => e.capSec === PATTERN_CAP_SEC));
});

test("a heavy file already on the slow list keeps its own entry", () => {
  const listed = [{ file: "a/b.heavy.test.ts", capSec: 60, owner: "x", reason: "y" }];
  assert.deepEqual(withPatternSlow(["a/b.heavy.test.ts"], listed), listed);
});
