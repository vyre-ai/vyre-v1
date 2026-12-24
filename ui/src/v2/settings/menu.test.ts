// A menu inside a sentence opens under the word it belongs to. It sat in a paragraph, where the browser does not allow a block, so it was thrown out to the top of the page.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { openSurface, closeBrowser } from "../harness/browser.ts";

after(closeBrowser);

test("the menu of a word in a sentence opens right under it, on a computer and on a phone", async () => {
  for (const size of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
    const h = await openSurface("settings", { size, view: "settings", start: ["still", "page=ai"] });
    await h.waitFor("[data-a=menu][data-m=lt-space]");
    await h.click("[data-a=menu][data-m=lt-space]");
    const at = await h.page.evaluate(() => {
      const word = document.querySelector("[data-a=menu][data-m=lt-space]")!.getBoundingClientRect();
      const pop = document.querySelector(".vg-pop")!.getBoundingClientRect();
      return { gap: pop.top - word.bottom, left: pop.left, right: pop.right };
    });
    assert.ok(at.gap >= -4 && at.gap <= 16, `${size.width}: the menu is ${Math.round(at.gap)}px from its word`);
    assert.ok(at.left >= 0 && at.right <= size.width, `${size.width}: the menu runs off the screen (${Math.round(at.left)} to ${Math.round(at.right)})`);
    assert.deepEqual(h.errors(), []);
    await h.close();
  }
});
