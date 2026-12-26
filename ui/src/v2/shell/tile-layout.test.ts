// Where a tile of Home stands on the screen: its picture reaches both sides of the tile, so every line keeps the words' edge, and no half word is shown.
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { closeBrowser, openSurface } from "../harness/browser.ts";

after(closeBrowser);

for (const width of [1440, 1000, 420]) {
  test(`at ${width} a tile draws from its own edges and cuts no small words`, async () => {
    const s = await openSurface("shell", { now: "2026-12-26T11:00:00Z", size: { width, height: 900 } });
    try {
      await s.waitFor(".x7-tile .x7-pic");
      await s.page.waitForTimeout(300);
      const seen = await s.page.evaluate(() => Array.from(document.querySelectorAll<HTMLElement>(".x7-tile")).map((tile) => {
        const t = tile.getBoundingClientRect();
        const p = tile.querySelector<HTMLElement>(".x7-pic")!.getBoundingClientRect();
        const line = tile.querySelector<HTMLElement>(".x7-c2n>span");
        return { left: Math.round(p.left - t.left), right: Math.round(t.right - p.right), cut: !!line && !line.hidden && line.scrollWidth > line.clientWidth ? line.textContent : "" };
      }));
      assert.ok(seen.length, "Home has tiles");
      for (const tile of seen) assert.deepEqual(tile, { left: 0, right: 0, cut: "" });
    } finally {
      await s.close();
    }
  });
}
