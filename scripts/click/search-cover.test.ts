// The button check (scripts/click) has to know the search box's dark backdrop, or it calls every button behind it dead. A real browser: where a pointer lands is the point.
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { FRAME, pointFor } from "./page-side.mjs";
import { closeBrowser, haveBrowser, open } from "../../ui/src/v2/shell/tests/harness.ts";

const ok = await haveBrowser();
after(() => closeBrowser());

test("the search box: a button behind it counts as behind a layer, and one Escape frees it", { skip: ok ? false : "no Chromium on this machine" }, async () => {
  const h = await open({});
  try {
    // in the app something stays beside this screen, so the backdrop is not as large as the window
    await h.page.keyboard.press("/");
    await h.page.waitForSelector(".pal");
    await h.page.keyboard.type("Test");
    await h.page.$eval(".scrim", (e) => Object.assign(((e as HTMLElement).offsetParent as HTMLElement).style, { width: "75%" }));
    await h.page.$eval(".sg-me", (e) => e.setAttribute("data-dbg-i", "1"));
    const behind = await h.page.evaluate(pointFor, [1, FRAME]);
    assert.equal(behind.x, null, "the backdrop covers the button");
    assert.equal(behind.layer, true, `seen as a layer, not as something that stays (${behind.cover})`);
    await h.page.keyboard.press("Escape");
    await h.page.waitForSelector(".pal", { state: "detached" });
    assert.notEqual((await h.page.evaluate(pointFor, [1, FRAME])).x, null);
    assert.deepEqual(h.errors, [], "no page errors");
  } finally {
    await h.close();
  }
});
