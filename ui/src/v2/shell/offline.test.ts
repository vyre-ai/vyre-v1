// When the projects cannot be read, Home says why and offers another try; it never claims the screen is empty.
import assert from "node:assert/strict";
import test from "node:test";
import { closeBrowser, haveBrowser, open } from "./tests/harness.ts";

const ok = await haveBrowser();
test.after(closeBrowser);

const said = `[...document.querySelectorAll('.x7-screen[data-s="0"] .x7-scre')].map((e) => e.textContent).join(' ')`;

test("a read that fails says so, and Try again fills the screen", { skip: ok ? false : "no Chromium on this machine" }, async () => {
  const h = await open({ fail: ["shell.projects"] });
  try {
    assert.equal(await h.page.evaluate(said), "Couldn't load this. Try again");
    assert.equal(await h.page.locator(".x7-wg").count(), 0);
    await h.page.evaluate("window.__shell.fail.length = 0");
    await h.page.locator('.x7-screen[data-s="0"] [data-act="wall-again"]').click();
    await h.page.waitForSelector(".x7-wg");
    assert.equal(await h.page.locator(".x7-scre button").count(), 0);
    assert.deepEqual(h.errors, []);
  } finally {
    await h.close();
  }
});

test("with no connection it says offline, and fills in by itself when the connection returns", { skip: ok ? false : "no Chromium on this machine" }, async () => {
  const h = await open({ fail: ["shell.projects"] });
  try {
    await h.page.context().setOffline(true);
    await h.page.locator('.x7-screen[data-s="0"] [data-act="wall-again"]').click();
    await h.page.waitForFunction(`${said} === "You're offline. Try again"`);
    await h.page.evaluate("window.__shell.fail.length = 0");
    await h.page.context().setOffline(false);
    await h.page.waitForSelector(".x7-wg");
    assert.deepEqual(h.errors, []);
  } finally {
    await h.close();
  }
});
