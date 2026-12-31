// Coming back to a window finds it where it was left, walked in a real browser.
// @reads ../harness/harness.ts
import test from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";

test("Back finds a list where it was left, not at the top", async () => {
  const s = await openSurface("shell", { size: { width: 1440, height: 420 }, now: "2026-12-17T09:00:00Z" });
  const settle = () => s.page.evaluate("new Promise((done) => setTimeout(done, 400))");
  const go = async (name: string): Promise<void> => {
    await s.click('.sg-pane .x7-arrow[data-id="root"]');
    await s.click(`.x7-pathm [role=menuitem]:has-text("${name}")`);
    await settle();
  };
  const list = "document.querySelector('.sg-pane .v2-files').closest('.sg-pb')";
  await s.waitFor(".x7-scrn");
  await s.click('.x7-panel[data-id="calls"] .x7-pn');
  await go("Files");
  assert.equal(await s.page.evaluate(`(${list}.scrollTop = 40, ${list}.scrollTop)`), 40, "the list is long enough to scroll");
  await go("Mail");
  assert.equal(await s.count(".sg-pane .v2-files"), 0);
  await s.page.evaluate("document.querySelector('.sg-pane').dispatchEvent(new MouseEvent('mouseup', { button: 3, bubbles: true }))");
  await settle();
  assert.equal(await s.page.evaluate(`${list}.scrollTop`), 40);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test.after(closeBrowser);
