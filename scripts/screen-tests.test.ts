// A screen test builds its page from the folders while it runs, so its imports do not show which screens it opens. Before this, the runner replayed an old pass after a screen
// had changed, and a join did not even pick the test (24 Dec 2026).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { imports, opensScreen } from "./lib/graph.mjs";
import { select } from "./ci-select.mjs";

const files: Record<string, string> = {
  "ui/src/v2/harness/build.ts": `import { build } from "esbuild";`,
  "ui/src/v2/harness/browser.ts": `import { build } from "./build.ts";`,
  "ui/src/v2/share/index.ts": `export const mount = 1;`,
  "ui/src/v2/share/share.css": `.a{}`,
  "ui/src/v2/share/share.test.ts": `import "../harness/browser.ts";`,
  "ui/src/v2/own/entry.ts": `export const x = 1;`,
  "ui/src/v2/own/own.test.ts": `const { build } = await import("esbuild");`,
  "ui/src/v2/words.ts": `export const w = 1; // esbuild bundles this`,
  "lib/a.ts": `export const a = 1;`,
  "lib/a.test.ts": `import "./a.ts";`,
  "lib/b.test.ts": `import "./a.ts";`,
};
for (let i = 0; i < 12; i++) files[`lib/n${i}.test.ts`] = "";
const tracked = new Set(Object.keys(files));
const read = (f: string): string => files[f]!;
const picks = (changed: string[]) => select({ changed, tracked, read });
const SCREEN = ["ui/src/v2/own/own.test.ts", "ui/src/v2/share/share.test.ts"];

test("changing a screen picks every test that builds a page", () => {
  for (const f of ["ui/src/v2/share/index.ts", "ui/src/v2/own/entry.ts"]) {
    const r = picks([f]);
    assert.equal(r.all, false, `${f}: ${r.why.join()}`);
    assert.deepEqual(r.files, SCREEN, f);
  }
});

test("a style file no test imports still runs everything, as before", () => {
  assert.equal(picks(["ui/src/v2/share/share.css"]).all, true);
});

test("a screen file that was deleted picks them too", () => {
  assert.deepEqual(picks(["ui/src/v2/share/gone.ts"]).files, SCREEN);
});

test("a change that is no screen does not pick them", () => {
  assert.deepEqual(picks(["lib/a.ts"]).files, ["lib/a.test.ts", "lib/b.test.ts"]);
});

test("a screen file that no test imports is still said to be uncovered", () => {
  assert.deepEqual(picks(["ui/src/v2/words.ts"]).uncovered, ["ui/src/v2/words.ts"]);
});

test("only a test that builds a page counts as opening a screen", () => {
  const fwd = imports(tracked, read);
  for (const f of SCREEN) assert.equal(opensScreen(f, fwd, read), true, f);
  assert.equal(opensScreen("lib/a.test.ts", fwd, read), false);
});

test("in this repo a changed screen picks the tests that open it, and their pass is never kept", () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const real = new Set(spawnSync("git", ["ls-files"], { cwd: root, encoding: "utf8" }).stdout.split("\n").filter(Boolean));
  const get = (f: string): string => fs.readFileSync(root + f, "utf8");
  const r = select({ changed: ["ui/src/v2/files/index.ts"], tracked: real, read: get });
  const fwd = imports(real, get);
  for (const t of ["ui/src/v2/files/files.test.ts", "ui/src/v2/conformance.test.ts", "ui/src/v2/phone/phone.test.ts"]) {
    assert.ok(r.all || r.files.includes(t), `${t} is not picked`);
    assert.equal(opensScreen(t, fwd, get), true, t);
  }
  assert.match(fs.readFileSync(root + "scripts/test-run.mjs", "utf8"), /const nocache = \(f\) =>.*opensScreen\(f, fwd, read\)/);
});
