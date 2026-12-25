import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { runFile } from "./test-run.ts";

const linux = { skip: process.platform !== "linux" && "the folder of its own is for the Linux build machines" };

// A test file as tests are written: it makes folders in the temporary folder and leaves them. It says where through a file outside.
const leaver = (note: string, end: string) => `
  import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import { test } from "node:test";
  test("leaves things", () => {
    const left = fs.mkdtempSync(path.join(os.tmpdir(), "left-"));
    fs.writeFileSync(path.join(left, "big"), "x");
    fs.writeFileSync(path.join(os.tmpdir(), "tsc-cache-v1", "own-tmp-proof"), "kept");
    fs.writeFileSync(${JSON.stringify(note)}, left);
    ${end}
  });`;

for (const [name, end, ok] of [
  ["passes", "", true],
  ["fails", 'throw new Error("no")', false],
] as const)
  test(`what a test file leaves in the temporary folder is gone when it ${name}`, linux, async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "owntmp-"));
    const note = path.join(dir, "note"),
      file = path.join(dir, "leaver.test.mjs");
    fs.writeFileSync(file, leaver(note, end));
    const r = await runFile(file, { cwd: process.cwd() });
    assert.equal(r.ok, ok);
    const left = fs.readFileSync(note, "utf8");
    assert.equal(fs.existsSync(left), false, `still there: ${left}`);
    assert.equal(fs.existsSync(path.dirname(left)), false, "the folder of its own is still there");
    // a cache that files share is not lost with the folder
    assert.equal(fs.readFileSync(path.join(os.tmpdir(), "tsc-cache-v1", "own-tmp-proof"), "utf8"), "kept");
    fs.rmSync(dir, { recursive: true, force: true });
  });

test("both runners give a file a folder of its own", () => {
  for (const f of ["scripts/test-run.ts", "scripts/test-run.mjs"]) {
    const src = fs.readFileSync(f, "utf8");
    assert.match(src, /ownTmp\(/, f);
    assert.match(src, /\.drop\(\)/, f);
  }
});
