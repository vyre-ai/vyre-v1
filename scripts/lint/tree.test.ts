// The two release checks that look at the whole tree, run at every join, so faults cannot pile up unseen until a release: which part of the code may use which (scripts/boundaries.ts), and no key-shaped text (scripts/security/secret-scan.ts).
// @nocache: it reads the whole tree through two scripts, which no import shows.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

for (const [name, script] of [
  ["the layer rules hold over the whole tree", "scripts/boundaries.ts"],
  ["nothing in the tree looks like a real key", "scripts/security/secret-scan.ts"],
] as const) {
  test(name, () => {
    const run = spawnSync(process.execPath, [script], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
    const said = `${run.stdout}${run.stderr}`.split("\n").filter((line) => !line.startsWith("  known:"));
    assert.equal(run.status, 0, said.slice(0, 60).join("\n"));
  });
}
