import test, { after } from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";

after(closeBrowser);

test("from Settings, a picked person can be allowed to change an automation", async () => {
  const s = await openSurface("run", { view: "loop", id: "fu", start: ["kept"], now: "2026-12-12T06:45:00Z", size: { width: 1280, height: 900 } });
  await s.click('[data-a="ptab"][data-v="settings"]');
  // the page says who can see it before anything is pressed
  await s.page.waitForSelector("text=Only you can see");
  await s.click('[data-a="alshare"]');
  const win = s.page.locator("dialog.v2-share");
  await win.locator(".who").waitFor();
  await win.locator(".opt", { hasText: "People you pick" }).click();
  await win.locator(".pick", { hasText: "Maya Chen" }).click();
  const may = win.locator(".may");
  await may.waitFor();
  assert.equal(await may.getAttribute("aria-checked"), "false");
  await may.click();
  await win.locator('.may[aria-checked="true"]').waitFor();
  if (process.env.SHOTS) await s.page.screenshot({ path: process.env.SHOTS + "/share.png" });
  await win.locator('[data-s="close"]').click();
  await s.page.locator('[data-a="alundo"]').click();
  await s.page.getByText("Only you can see").waitFor();
  assert.deepEqual(s.errors(), []);
});
