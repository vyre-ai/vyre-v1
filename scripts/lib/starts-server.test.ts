// A pass of a test that starts a server is never kept: its imports do not show the code the server loads, so an old pass was shown for changed code (22 Dec 2026).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { SERVER, importsAndNamed, reachesServer, startsServer } from "./graph.mjs";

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
  assert.match(src, /const nocache = .*\|\| reachesServer\(f, fwd\) \|\|/);
});

test("a test that starts a server through a helper is found, whatever its name is", () => {
  const tree: Record<string, string> = {
    "host/tests/stale.test.ts": 'import { boot } from "./rig.ts";',
    "host/tests/rig.ts": 'import { startDaemon } from "../src/daemon/daemon.ts";',
    "host/tests/child.test.ts": 'spawn(process.execPath, [fileURLToPath(new URL("../src/daemon/run.ts", import.meta.url))]);',
    "host/src/daemon/run.ts": 'import { startDaemon } from "./daemon.ts";',
    [SERVER]: "export async function startDaemon() {}",
    "host/tests/plain.test.ts": 'import { x } from "../src/x.ts";',
    "host/src/x.ts": "export const x = 1;",
  };
  const fwd = importsAndNamed(new Set(Object.keys(tree)), (f: string) => tree[f]);
  assert.equal(reachesServer("host/tests/stale.test.ts", fwd), true, "through a helper");
  assert.equal(reachesServer("host/tests/child.test.ts", fwd), true, "as a program of its own");
  assert.equal(reachesServer("host/tests/plain.test.ts", fwd), false);
});

test("the program that starts the server is still where the runner looks for it", () => {
  assert.match(fs.readFileSync(new URL(`../../${SERVER}`, import.meta.url), "utf8"), /export async function startDaemon\(/);
});
