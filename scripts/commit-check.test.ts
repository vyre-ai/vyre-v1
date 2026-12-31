// Which type faults stop a commit (scripts/commit-check.ts): the ones in lines you changed.
// @reads /scripts/commit-check.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { changedLines, faultsInChanges } from "./commit-check-read.ts";

const diff = `diff --git a/a.ts b/a.ts
--- a/a.ts
+++ b/a.ts
@@ -3,0 +4,2 @@
+x
+y
@@ -9 +11 @@
-old
+new
@@ -20,2 +21,0 @@
-gone
-gone
`;

test("the changed lines of a diff, by file", () => {
  assert.deepEqual([...changedLines(diff).get("a.ts")!], [4, 5, 11]);
});

test("a type fault in a changed line stops the commit, an old fault beside it does not", () => {
  const out = "a.ts(4,3): error TS1: new fault\na.ts(30,1): error TS2: old fault\nb.ts(4,1): error TS3: not touched\n";
  assert.deepEqual(faultsInChanges(out, changedLines(diff)), ["a.ts(4,3): error TS1: new fault"]);
});

test("with nothing staged the check lets the commit through", () => {
  const root = fileURLToPath(new URL("../", import.meta.url));
  const dir = mkdtempSync(path.join(os.tmpdir(), "commit-check-"));
  const env = { ...process.env, GIT_INDEX_FILE: path.join(dir, "index") };
  try {
    execFileSync("git", ["read-tree", "HEAD"], { cwd: root, env });
    const r = spawnSync(process.execPath, ["scripts/commit-check.ts"], { cwd: root, env, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Seen in a hook: a test that runs `git init` in a folder of its own writes into the real repo when GIT_DIR is set.
test("what the check starts gets none of the hook's git settings", () => {
  const src = readFileSync(new URL("./commit-check.ts", import.meta.url), "utf8");
  assert.match(src, /startsWith\("GIT_"\)/);
  assert.match(src, /spawn\(cmd, rest, \{ cwd: root, env: cleanEnv \}\)/);
});
