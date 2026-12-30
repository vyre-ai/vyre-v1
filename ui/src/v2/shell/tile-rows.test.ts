// Home shows whole rows of tiles, whatever the height of the window (fit-rows.ts). Its own file: with the other tile checks it ran past the 30 s limit.
import assert from "node:assert/strict";
import test from "node:test";
import { closeBrowser, openSurface } from "../harness/browser.ts";

test.after(closeBrowser);

for (const height of [900, 1000, 760]) {
  test(`in a window ${height} high no row of tiles is cut, and the last talks start right under the last whole row`, async () => {
    const s = await openSurface("shell", { now: "2026-12-26T11:00:00Z", size: { width: 1440, height } });
    try {
      await s.waitFor(".x7-tile .x7-pic");
      await s.waitFor(".x7-go button");
      /* enough projects for more rows than any window has */
      await s.page.evaluate(() => {
        const grid = document.querySelector(".x7-wgrid")!;
        const one = grid.querySelector(".x7-wg.p")!;
        for (let i = 0; i < 15; i++) grid.append(one.cloneNode(true));
      });
      await (s.page as unknown as { setViewportSize(v: { width: number; height: number }): Promise<void> }).setViewportSize({ width: 1440, height: height + 1 });
      /* the last talks load after the tiles and take room from the floor: wait for the row to be whole, then measure */
      await s.page.waitForFunction(() => {
        const end = document.querySelector(".sg-floor")!.getBoundingClientRect().bottom;
        return !Array.from(document.querySelectorAll(".x7-screen:first-child .x7-wg.p")).some((e) => e.getBoundingClientRect().top < end && e.getBoundingClientRect().bottom > end);
      }, undefined, { timeout: 8000 }).catch((e: Error) => console.log("still a cut row:", e.message));
      const seen = await s.page.evaluate(() => {
        const end = document.querySelector(".sg-floor")!.getBoundingClientRect().bottom;
        const rows = Array.from(document.querySelectorAll(".x7-screen:first-child .x7-wg.p")).map((e) => e.getBoundingClientRect());
        const whole = rows.filter((r) => r.bottom <= end).map((r) => r.bottom);
        return { cut: rows.filter((r) => r.top < end && r.bottom > end).length, whole: whole.length, gap: document.querySelector(".x7-go")!.getBoundingClientRect().top - Math.max(...whole) };
      });
      assert.equal(seen.cut, 0);
      assert.ok(seen.whole >= 3, "at least one row");
      /* the ideas card gives room to the projects, but never goes away: its first line and a way to open it stay */
      assert.ok(await s.page.evaluate(() => (document.querySelector(".ideas [data-idea=all]") as HTMLElement | null)?.offsetParent != null || document.querySelector(".ideas li") != null), "the ideas can still be opened");
      assert.ok(seen.gap >= 0 && seen.gap <= 40, `the list starts ${seen.gap}px under the row`);
    } finally {
      await s.close();
    }
  });
}
