import test from "node:test";
import assert from "node:assert/strict";
import { readApp } from "../pages/GithubApp.tsx";

test("a Space with no GitHub App never asks GitHub for installations: the call is sure to fail with provider.auth_failed (#939)", async () => {
  const asked: string[] = [];
  const out = await readApp(async (cap) => {
    asked.push(cap);
    if (cap === "github.app.get") throw Object.assign(new Error("no app"), { code: "validation.not_found" });
    throw Object.assign(new Error("not connected"), { code: "provider.auth_failed" });
  }, true);
  assert.deepEqual(asked, ["github.app.get"]);
  assert.deepEqual(out, { app: null, installs: [] });
});

test("a Space with an App reads its installs; a refused read leaves the App and no installs", async () => {
  const app = { slug: "acme" };
  const ok = await readApp(async (cap) => (cap === "github.app.get" ? app : { installations: [{ id: 1 }] }), true);
  assert.deepEqual(ok, { app, installs: [{ id: 1 }] });
  const refused = await readApp(async (cap) => {
    if (cap === "github.app.get") return app;
    throw new Error("down");
  }, true);
  assert.deepEqual(refused, { app, installs: [] });
});

test("without an App of its own the page asks nothing", async () => {
  const asked: string[] = [];
  const out = await readApp(async (cap) => {
    asked.push(cap);
    return {};
  }, false);
  assert.deepEqual(asked, []);
  assert.deepEqual(out, { app: null, installs: [] });
});
