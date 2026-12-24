// A pass of a test that starts a server is never kept: its imports do not show the code the server loads, so an old pass was shown for changed code (22 Dec 2026).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { startsServer } from "./graph.mjs";

test("a test that starts a server or a browser is told by its name", () => {
  for (const f of [
    "test/a.live.test.ts",
    "ui/b.browser.test.ts",
    "host/c.booted.test.ts",
    "x.heavy.test.mjs",
    "y.e2e.test.ts",
    "z.perf.test.ts",
  ])
    assert.equal(startsServer(f), true, f);
  for (const f of ["lib/tests/live.test.ts", "modules/chat/tests/sidebar.read.test.ts", "test/support/a.live.ts"])
    assert.equal(startsServer(f), false, f);
});

test("the runner asks for it before it uses a saved pass", () => {
  const src = fs.readFileSync(new URL("../test-run.mjs", import.meta.url), "utf8");
  assert.match(src, /const nocache = \(f\) => startsServer\(f\) \|\| slowBy\.has\(f\) \|\|/);
});
