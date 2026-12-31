// A long figure on a tile of Home keeps every digit, and the word on its right stays inside the tile.
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { closeBrowser, openSurface } from "../harness/browser.ts";

after(closeBrowser);

for (const width of [1440, 1000, 420]) {
  test(`at ${width} a seven digit figure keeps every digit and the word on the right stays inside the tile`, async () => {
    const s = await openSurface("shell", { now: "2026-12-26T11:00:00Z", size: { width: width === 1440 ? 700 : width + 40, height: 900 } });
    try {
      await s.waitFor(".x7-tile .x7-pic");
      await s.page.evaluate(() => {
        const row = document.querySelector(".x7-tile .x7-c2n")!;
        row.querySelector("b")!.textContent = "1,003,450";
        row.querySelector("i.tr")!.textContent = "Needs you";
      });
      /* a change of width draws the tiles again, as turning a phone does */
      await (s.page as unknown as { setViewportSize(v: { width: number; height: number }): Promise<void> }).setViewportSize({ width, height: 900 });
      /* the tiles are drawn again a frame or more later, later still on a busy machine: wait until every word is inside, and let the check below say what is not */
      const late = await s.page.waitForFunction(() => Array.from(document.querySelectorAll(".x7-tile .x7-c2n")).every((row) => row.querySelector("i.tr")!.getBoundingClientRect().right <= row.getBoundingClientRect().right + 0.5), undefined, { timeout: 8000 }).then(() => "", () => "a word still stood outside its tile after 8 s");
      const seen = await s.page.evaluate(() => Array.from(document.querySelectorAll<HTMLElement>(".x7-tile .x7-c2n")).map((row) => {
        const edge = row.getBoundingClientRect().right;
        const b = row.querySelector<HTMLElement>("b")!;
        return { figure: b.textContent, over: Math.max(0, Math.round(row.querySelector<HTMLElement>("i.tr")!.getBoundingClientRect().right - edge)), size: parseFloat(getComputedStyle(b).fontSize) };
      }));
      assert.deepEqual([seen[0]!.figure, seen[0]!.over], ["1,003,450", 0], late);
      assert.ok(seen[0]!.size >= 20 && seen[0]!.size <= 38, "readable");
      for (const other of seen.slice(1)) assert.equal(other.over, 0);
    } finally {
      await s.close();
    }
  });
}
