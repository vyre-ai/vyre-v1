// Guard: the list of what can stop a release is readable out of the workflows as they are now. A new gate in release.yml fails here until release-plan.ts knows it.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { plan } from "./release-plan.ts";

test("every gate of the release is known, each kind of run has files, and the files are there", () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const p = plan(root);
  for (const [name, files] of Object.entries(p.groups)) {
    assert.ok(files.length > 0, `no ${name} files read out of the workflows`);
    assert.deepEqual(files.filter((f) => !fs.existsSync(root + f)), [], name);
  }
  assert.ok(p.github.includes("package"));
});
