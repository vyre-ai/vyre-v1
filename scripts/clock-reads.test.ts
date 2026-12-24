// @nocache  (the tree is read by the script it runs)
// K10 guard: the count of direct clock reads may only go down.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { countReads, overBaseline } from "./clock-reads.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

test("it counts the five kinds of read per top folder, and skips comments, tests and the clock module", () => {
  const c = countReads({
    "host/src/a.ts": "const a = Date.now(); const b = new Date(); // Date.now() in a comment\nsetTimeout(f, 1); setInterval(g, 2); performance.now();",
    "host/src/b.ts": "const d = new Date(5); const e = new Date(x);",
    "host/tests/c.ts": "Date.now()",
    "host/src/c.test.ts": "Date.now()",
    "agent/src/x.ts": "/* Date.now() */ Date.now()",
    "kernel/src/clock/index.ts": "Date.now()",
  });
  assert.deepEqual(c.total, { agent: 1, host: 5 });
  assert.deepEqual(c.byFolder.host, { "Date.now": 1, "new Date()": 1, "performance.now": 1, setTimeout: 1, setInterval: 1 });
});

test("a folder above its baseline, or a new folder with any read, is reported", () => {
  assert.deepEqual(overBaseline({ host: 5, kernel: 0 }, { host: 5 }), []);
  assert.deepEqual(overBaseline({ host: 6 }, { host: 5 }), ["host: 6 reads, baseline 5"]);
  assert.deepEqual(overBaseline({ kernel: 1 }, {}), ["kernel: 1 reads, baseline 0"]);
});

test("the real tree is not above scripts/clock-baseline.json", () => {
  const r = spawnSync("node", [join(ROOT, "scripts/clock-reads.ts"), "--check"], { cwd: ROOT, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const base = JSON.parse(readFileSync(join(ROOT, "scripts/clock-baseline.json"), "utf8")) as { total: Record<string, number> };
  assert.ok(Object.keys(base.total).length > 3);
});
