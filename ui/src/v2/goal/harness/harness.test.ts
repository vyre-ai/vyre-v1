// The page the pictures come from: every view it is asked for opens and draws, and the missed goal really is a missed one. Without a browser.
// @reads /ui/src/v2/goal/harness/shoot.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { fakeEl, settle } from "../rig.ts";
import { show } from "./entry.ts";

const SHOOT = fileURLToPath(new URL("./shoot.mjs", import.meta.url));

async function draw(hash: string): Promise<string> {
  const f = fakeEl();
  show(f.el, hash);
  await settle();
  return f.html();
}

test("every view the pictures are taken of draws something of its own", async () => {
  const r = spawnSync(process.execPath, [SHOOT, "--list"], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const views = r.stdout.trim().split("\n").map((l) => l.split("\t") as [string, string]);
  assert.ok(views.length > 10);
  for (const [name, hash] of views) assert.ok((await draw(`${hash},light,still`)).length > 200, name);
});

test("the missed goal shows its history, with the end in it", async () => {
  const h = await draw("goal,missed,tab=activity,light,still");
  assert.match(h, /11 November/);
  assert.match(h, /did not answer|could not check in/);
  assert.ok(h !== (await draw("goal,tab=activity,light,still")));
});
