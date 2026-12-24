// Slow by rule (scripts/lib/slow-list.mjs): a file that boots a daemon, or is heavy by name, runs under the slow cap and never in a 30 s fast shard.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { LONG, LONG_CAP_SEC, PATTERN_CAP_SEC, capTimesFor, withPatternSlow } from "./slow-list.mjs";

test("a *.heavy.test.* file is slow by rule, like a .live or .booted one, with the slow cap", () => {
  const files = [
    "host/tests/daemon.damaged-cycle.heavy.test.ts",
    "modules/computers/tests/sbrowser.asker.heavy.test.ts",
    "test/x.live.test.ts",
    "test/y.booted.test.ts",
    "lib/plain.test.ts",
  ];
  const slow = withPatternSlow(files, []) as Array<{ file: string; capSec: number }>;
  assert.deepEqual(slow.map((e) => e.file).sort(), files.slice(0, 4).sort(), "everything but the plain test");
  assert.ok(slow.every((e) => e.capSec === PATTERN_CAP_SEC));
});

test("a heavy file already on the slow list keeps its own entry", () => {
  const listed = [{ file: "a/b.heavy.test.ts", capSec: 60, owner: "x", reason: "y" }];
  assert.deepEqual(withPatternSlow(["a/b.heavy.test.ts"], listed), listed);
});

test("only the named long files get five minutes, also one that is on the slow list, and each of them exists", () => {
  const month = "test/month.live.test.ts";
  const listed = "modules/access/tests/share.incremental.test.ts";
  const slow = withPatternSlow(
    [month, "test/x.live.test.ts", listed],
    [{ file: listed, capSec: 120, owner: "x", reason: "y" }],
  ) as Array<{ file: string; capSec: number }>;
  const cap = (f: string): number | undefined => slow.find((e) => e.file === f)?.capSec;
  assert.equal(cap(month), LONG_CAP_SEC);
  assert.equal(cap(listed), LONG_CAP_SEC);
  assert.equal(cap("test/x.live.test.ts"), PATTERN_CAP_SEC);
  for (const f of LONG) assert.ok(fs.existsSync(f), `${f} is on the long list and is not there`);
});

test("a test with a limit of its own hears how much more time its file has", () => {
  assert.equal(capTimesFor(30_000), "1");
  assert.equal(capTimesFor(LONG_CAP_SEC * 1000), "2.5");
});
