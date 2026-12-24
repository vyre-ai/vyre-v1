// The harness: the build finds the surface folders and bundles them, the page boots a surface on its sample and reports a missing one, and the commands answer without a browser.
import test from "node:test";
// @reads /ui/src/v2/harness/shoot.mjs
// @reads /ui/src/v2/harness/real.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import type {} from "../css.d.ts";
import { createRegistry } from "../registry.ts";
import { boot } from "./harness.ts";
import { build, discover } from "./build.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "../../../..");

test("discover finds the demo surface with its parts", () => {
  const demo = discover().find((s: { name: string }) => s.name === "demo");
  assert.ok(demo);
  assert.deepEqual([demo.css, demo.sample, demo.live], [true, true, false]);
});

test("build bundles every surface folder into one script and one stylesheet", async () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "v2-harness-"));
  try {
    const r = await build({ out });
    assert.ok(r.surfaces.includes("demo"));
    for (const f of ["index.html", "harness.js", "harness.css"]) assert.ok(fs.existsSync(path.join(out, f)), f);
    assert.match(fs.readFileSync(path.join(out, "harness.css"), "utf8"), /--floor:\s*#f7f7f8/);
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
});

test("shoot --list prints the surfaces and needs no browser", () => {
  const r = spawnSync(process.execPath, [path.join(HERE, "shoot.mjs"), "--list"], { cwd: REPO, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^demo$/m);
});

test("real.mjs says what to build first when there is no export", () => {
  const r = spawnSync(process.execPath, [path.join(HERE, "real.mjs"), "--dist", "/nonexistent-dist"], {
    cwd: REPO,
    encoding: "utf8",
  });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /no web export/);
});

test("boot reports a missing surface by name and what is there", async () => {
  const g = globalThis as Record<string, unknown>;
  const body = { style: { cssText: "" }, appendChild() {} };
  const host = { className: "", dataset: {} as Record<string, string>, style: { cssText: "" }, textContent: "" };
  g["requestAnimationFrame"] = () => 0;
  g["location"] = { search: "?mod=nope" };
  g["window"] = { addEventListener() {} };
  g["document"] = { documentElement: { style: {} }, body, createElement: () => host };
  try {
    const reg = createRegistry();
    reg.add("a", "A", { load: async () => ({ mount: () => ({ update() {}, unmount() {} }) }) });
    await boot(reg);
    const w = g["window"] as { __v2: { ready: boolean; error: string | null } };
    assert.equal(w.__v2.ready, true);
    assert.match(w.__v2.error ?? "", /no surface named nope\. Surfaces: a/);
    assert.match(host.textContent, /no surface named nope/);
  } finally {
    delete g["requestAnimationFrame"];
    delete g["location"];
    delete g["window"];
    delete g["document"];
  }
});
