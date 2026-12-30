// What sits over the frame goes away again, and a folder's page shows one box to write in. In a real browser.
// @reads /ui/src/v2/shell/tests/harness-entry.ts
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { closeBrowser, haveBrowser, open } from "./tests/harness.ts";
import type { Harness } from "./tests/harness.ts";

const ok = await haveBrowser();
after(() => closeBrowser());
const t = (name: string, fn: () => Promise<void>) => test(name, { skip: ok ? false : "no Chromium on this machine" }, fn);

async function withShell(fn: (h: Harness) => Promise<void>, o: Parameters<typeof open>[0] = {}): Promise<void> {
  const h = await open(o);
  try {
    await fn(h);
    assert.deepEqual(h.errors, [], "no page errors");
  } finally {
    await h.close();
  }
}

const used = { "test.folders": [{ id: "f_web", name: "Website" }] };
const menus = (h: Harness) => h.page.locator(".x7-folders").count();
const button = '.sg-dockbar [data-act="open-folder"]';
const openMenu = async (h: Harness) => {
  await h.page.click(button);
  await h.page.waitForSelector(".x7-folders");
};

t("the folder menu closes on a press beside it, on Escape, on its button again, and when another menu opens", () =>
  withShell(
    async (h) => {
      await openMenu(h);
      await h.page.mouse.click(20, 400);
      assert.equal(await menus(h), 0, "a press beside it");
      await openMenu(h);
      await h.page.keyboard.press("Escape");
      assert.equal(await menus(h), 0, "Escape");
      await openMenu(h);
      await h.page.click(button);
      assert.equal(await menus(h), 0, "its button again");
      await openMenu(h);
      await h.page.click('[data-act="me"]');
      await h.page.waitForSelector(".x7-acct");
      assert.equal(await menus(h), 0, "another menu");
    },
    { reads: used },
  ));

t("going to another window takes the folder menu away", () =>
  withShell(
    async (h) => {
      await openMenu(h);
      await h.page.click('.x7-folders [role^="menuitem"]:has-text("Website")');
      await h.page.waitForSelector(".sg-pane");
      assert.equal(await menus(h), 0);
    },
    { reads: used },
  ));

t("with no folder used yet the folder button opens Files at once, with no menu", () =>
  withShell(async (h) => {
    await h.page.click(button);
    await h.page.waitForSelector('.sg-pane[data-key^="files"]');
    assert.equal(await menus(h), 0);
  }));

t("a folder's page has one box to write in, and the words typed on Home are there again", () =>
  withShell(
    async (h) => {
      const boxes = () => h.page.$$eval("textarea", (all) => all.filter((e) => (e as HTMLElement).offsetParent !== null).map((e) => e.getAttribute("aria-label")));
      await h.page.fill(".x7-field", "Half a thought");
      await h.page.click(button);
      await h.page.waitForSelector(".sg-pane .fo");
      assert.deepEqual(await boxes(), ["Ask or change Files"], "outside a folder the one box is the one below");
      await h.page.click('.sg-pane .fo[data-name="Website"]');
      await h.page.waitForSelector(".fchats textarea");
      await h.page.waitForSelector(".sg-dockbar", { state: "hidden" });
      assert.deepEqual(await boxes(), ["What should we do in Website?"]);
      // adding and finding a file stay, both under the box's own plus, and the box holds nothing else
      assert.deepEqual(await h.page.$$eval(".fchats .cx-tools button", (all) => all.map((e) => e.getAttribute("aria-label"))), ["Add", "Send"]);
      const plus = '.fchats [data-c="plus"]';
      await h.page.click(plus);
      assert.deepEqual(await h.page.locator(".fcadd [role=menuitem]").allTextContents(), ["Add files", "Find a file"]);
      await h.page.keyboard.press("Escape");
      assert.equal(await h.page.locator(".fcadd .mn7").count(), 0, "Escape");
      await h.page.click(plus);
      await h.page.click(".fchats [data-where]");
      assert.equal(await h.page.locator(".fcadd .mn7").count(), 0, "a press beside it");
      await h.page.fill(".fchats textarea", "pricing");
      await h.page.click(plus);
      await h.page.click('.fcadd [data-c="find"]');
      await h.page.waitForSelector(".sg-dockbar", { state: "visible" });
      assert.equal(await h.page.locator(".fchats textarea").count(), 0, "the folder gives way to what was found");
      await h.page.click('[data-act="wall-toggle"].x7-home');
      await h.page.waitForSelector(".sg-dockbar", { state: "visible" });
      assert.equal(await h.page.inputValue(".x7-field"), "Half a thought");
    },
    { reads: { "test.files": true } },
  ));
