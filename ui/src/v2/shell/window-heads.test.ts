// Two windows side by side share one top bar: the same height, so their titles sit on one line, whichever opened first.
import test from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";

test.after(closeBrowser);

test("the top bars of two windows side by side are the same height", async () => {
  for (const width of [1440, 1000]) {
    for (const order of [["files", "team"], ["team", "files"]]) {
      const s = await openSurface("shell", { now: "2026-12-17T09:00:00Z", size: { width, height: 800 }, theme: "light" });
      try {
        const page = s.page as { locator(q: string): { click(): Promise<void> }; evaluate<T>(fn: () => T): Promise<T> };
        for (const k of order) { await s.click(".sg-space"); await s.advance(300); await page.locator(`[data-act="open-tool"][data-k="${k}"][role="menuitem"]`).click(); await s.advance(800); }
        const titles = await page.evaluate(() => [...document.querySelectorAll(".sg-panes .sg-ph .sg-pt")].map((e) => { const r = e.getBoundingClientRect(); return Math.round(r.top + r.height / 2); }));
        assert.equal(titles.length, 2);
        assert.equal(titles[0], titles[1], `${order.join(" then ")} at ${width}: titles at ${titles.join(" and ")}`);
      } finally { await s.close(); }
    }
  }
});
