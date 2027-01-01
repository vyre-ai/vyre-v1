// Every test whose name says `.live.` must be one the slow lane runs. The runner only runs a file when it is a test file by name, and a
// slow file runs only under --slow; a `.live.` file the runner does not select as a test, or does not mark slow, would run in no lane at all.
// A live test need not be listed in test/slow.json: the rule in scripts/lib/slow-list.mjs (any `.live.test.*`) makes it slow with the golden cap.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { TEST } from "./lib/graph.mjs";
import { withPatternSlow } from "./lib/slow-list.mjs";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const tracked = spawnSync("git", ["ls-files"], { cwd: repo, encoding: "utf8", maxBuffer: 1 << 28 }).stdout.split("\n").filter(Boolean);
const live = tracked.filter((f) => /\.live\./.test(f));

test("every file named .live. is a test the runner selects and the slow lane runs", () => {
  const notTests = live.filter((f) => !TEST.test(f));
  assert.deepEqual(notTests, [], `named .live. but the runner does not take it as a test file, so no lane runs it:\n${notTests.join("\n")}`);
  const slow = JSON.parse(readFileSync(join(repo, "test/slow.json"), "utf8"));
  const slowSet = new Set((withPatternSlow(live, slow, (f: string) => readFileSync(join(repo, f), "utf8")) as Array<{ file: string }>).map((s) => s.file));
  const fast = live.filter((f) => !slowSet.has(f));
  assert.deepEqual(fast, [], `named .live. but not marked slow, so the fast lane would cut it off at 30 s:\n${fast.join("\n")}`);
});

test("the guard sees the live tests (it would fail if the list came back empty)", () => {
  assert.ok(live.length > 100, `only ${live.length} live files found`);
});

test("a .live. file the runner would not select is caught", () => {
  const bad = ["x/a.live.ts", "x/b.live.test.ts"];
  assert.deepEqual(bad.filter((f) => !TEST.test(f)), ["x/a.live.ts"]);
});

test("the event-loop guards are given the long time limit: filling the large company alone takes about 100 s, so 120 s stopped them before they measured anything twice", () => {
  const guards = ["test/loop.guard.live.test.ts", "test/loop.guard.server.live.test.ts"];
  const got = withPatternSlow(guards, []) as Array<{ file: string; capSec: number }>;
  assert.deepEqual(got.map((s) => [s.file, s.capSec]), guards.map((f) => [f, 300]));
});
