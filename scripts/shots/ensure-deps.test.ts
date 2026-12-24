// A copy on the build box links node_modules to one shared folder. Installing through that link empties the folder for everyone (it happened on 22 Dec), so a linked folder is never installed into.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ensureDeps } from "./ensure-deps.mjs";

test("a linked node_modules is never installed into, and what it holds stays", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-deps-"));
  const shared = path.join(root, "shared");
  const repo = path.join(root, "repo");
  const bin = path.join(root, "bin");
  for (const d of [shared, repo, bin]) fs.mkdirSync(d);
  fs.writeFileSync(path.join(repo, "package.json"), "{}");
  fs.writeFileSync(path.join(repo, "package-lock.json"), "{}");
  fs.writeFileSync(path.join(shared, "kept"), "x");
  fs.symlinkSync(shared, path.join(repo, "node_modules"));
  // a stand-in npm that does what "npm ci" does to the folder first: empty it
  fs.writeFileSync(path.join(bin, "npm"), "#!/bin/sh\nrm -f node_modules/*\n", { mode: 0o755 });
  const PATH = process.env["PATH"];
  process.env["PATH"] = `${bin}:${PATH}`;
  t.after(() => {
    process.env["PATH"] = PATH;
    fs.rmSync(root, { recursive: true, force: true });
  });

  assert.equal(await ensureDeps(repo), false);
  assert.deepEqual(fs.readdirSync(shared), ["kept"]);
});
