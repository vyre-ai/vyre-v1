// Escape closes what is open, also right after opening it: the page redraws when something opens, and the key is only heard while the focus is inside the page.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { openSurface, closeBrowser } from "../harness/browser.ts";

after(closeBrowser);

test("Escape closes the sign-in window of each account at once, and goes back to the row that opened it", async () => {
  const h = await openSurface("settings", { view: "ai" });
  for (const prov of ["claude", "chatgpt"]) {
    const row = `[data-a=signin][data-p=${prov}]`;
    await h.click(row);
    await h.waitFor("[role=dialog]");
    await h.page.keyboard.press("Escape");
    assert.equal(await h.page.locator("[role=dialog]").count(), 0, `${prov}: the window is still there`);
    assert.equal(await h.page.evaluate((s) => document.activeElement === document.querySelector(s), row), true, `${prov}: the focus did not go back`);
  }
  assert.deepEqual(h.errors(), []);
  await h.close();
});

test("Escape closes the menu of a word in a sentence at once", async () => {
  const h = await openSurface("settings", { view: "settings", start: ["still", "page=ai"] });
  await h.waitFor("[data-a=menu][data-m=lt-space]");
  await h.click("[data-a=menu][data-m=lt-space]");
  await h.waitFor(".vg-pop");
  await h.page.keyboard.press("Escape");
  assert.equal(await h.page.locator(".vg-pop").count(), 0, "the menu is still there");
  await h.close();
});
