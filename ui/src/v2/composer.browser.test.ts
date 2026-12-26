// The message box has an edge in dark mode too: a shadow of "none" inside a list of shadows drops the whole list.
// @reads /ui/src/v2/composer.css
// @reads /ui/src/v2/tokens.css
import test from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "./harness/browser.ts";

test.after(closeBrowser);

for (const theme of ["light", "dark"] as const)
  test(`the message box has an edge in ${theme}, at rest and in use`, async () => {
    const s = await openSurface("room", { id: "web", theme });
    await s.waitFor(".v-box");
    const ring = () => s.page.evaluate(() => getComputedStyle(document.querySelector(".v-box")!).boxShadow);
    assert.notEqual(await ring(), "none");
    await s.page.click(".v-box .field");
    assert.notEqual(await ring(), "none");
    assert.deepEqual(s.errors(), []);
    await s.close();
  });
