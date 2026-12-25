// A new owner makes their first project on the 2.0 page: + on Home, a name, Enter. It opens, and it is there after a reload.
// Real server, real browser; the setup is walk-kit.ts.
import test from "node:test";
import assert from "node:assert/strict";
import { newOwner } from "./walk-kit.ts";

const NAME = "North pier repair";

test("a new owner makes a project from Home, it opens, and it is there after a reload", { timeout: 170_000 }, async (t) => {
  await newOwner(t, { size: { width: 1440, height: 900 } }, async ({ page, origin, ask, shot }) => {
    await page.goto(`${origin}/v2`);
    await page.locator(".x7-scrn button.add").click();
    await page.locator("[data-act=add-project]").click();
    await page.locator(".x7-newname").fill(NAME);
    await page.locator(".x7-newname").press("Enter");
    const opened = page.locator(".sg-pane").filter({ hasText: NAME });
    await opened.waitFor();
    await shot("project-1-made");

    const made = (await ask<{ projects: { title?: string }[] }>("projects.list", {})).projects.filter((p) => p.title === NAME);
    assert.equal(made.length, 1, "made once");

    await page.reload();
    await opened.waitFor();
    await shot("project-2-after-reload");
  });
});
