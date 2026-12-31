// Guard: a test file may not import a file that is not there.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { missing } from "./imports-exist.ts";

test("an import of a deleted file is named, an import that exists is not", () => {
  const src = 'import { a } from "../gone.ts";\nimport b from "../here.ts";\n';
  assert.deepEqual(missing(["lib/tests/a.test.ts"], new Set(["lib/here.ts"]), () => src), ["lib/tests/a.test.ts: ../gone.ts is not there"]);
});

test("every relative import in every test file of this repo exists", () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const r = spawnSync(process.execPath, [fileURLToPath(new URL("./imports-exist.ts", import.meta.url))], { cwd: root, encoding: "utf8" });
  assert.equal(r.status, 0, r.stdout.slice(-2000));
  assert.ok(fs.existsSync(root + "scripts/imports-exist.ts"));
});
