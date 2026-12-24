// @reads /scripts/test-run.mjs
// A test run that leaves out files somebody named says so and fails. Before 22 Dec it said "0 failed" and named none of them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
// @ts-expect-error plain JavaScript
import { leftOut } from "./lib/left-out.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const o = {
  tracked: new Set(["a.test.ts", "b.live.test.ts", "c.ts"]),
  slow: new Map([["b.live.test.ts", {}]]),
  isTest: (f: string) => f.endsWith(".test.ts"),
  slowRun: false,
};

test("each named file that will not run has its reason; flags and files that run are not named", () => {
  const got = leftOut(["a.test.ts", "b.live.test.ts", "c.ts", "new.test.ts", "--no-cache"], ["a.test.ts"], o) as {
    file: string;
    why: string;
  }[];
  assert.deepEqual(
    got.map((x) => x.file),
    ["b.live.test.ts", "c.ts", "new.test.ts"],
  );
  assert.match(got[0]!.why, /--slow/);
  assert.match(got[1]!.why, /not a test file/);
  assert.match(got[2]!.why, /git add/);
  assert.deepEqual(leftOut(["a.test.ts"], ["a.test.ts"], o), []);
});

test("the runner itself fails on a named file it leaves out, and --rest-ok lets a program's list pass", () => {
  const run = (...more: string[]) =>
    spawnSync(process.execPath, ["scripts/test-run.mjs", ...more, "--files", "scripts/no-such-file.test.ts"], {
      cwd: root,
      encoding: "utf8",
    });
  const r = run();
  assert.match(r.stdout, /NOT RUN scripts\/no-such-file\.test\.ts/);
  assert.notEqual(r.status, 0);
  assert.equal(run("--rest-ok").status, 0);
});
