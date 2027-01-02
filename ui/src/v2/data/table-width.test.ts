// A table in Data uses the width of its place, cuts no name or heading, and scrolls sideways only when the columns do not fit.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../library/test-compat.ts";

after(closeBrowser);

for (const width of [1440, 1280, 1040, 720]) {
  test(`at ${width} wide the table fills its place and no name or heading is cut`, async () => {
    const h = await openSurface(import.meta.dirname, { view: "table", id: "leads" });
    await h.page.setViewportSize({ width, height: 800 });
    await h.ready();
    await h.page.waitForSelector(".tb-tr[data-id]");
    const got = await h.page.evaluate(() => {
      const cut = (q: string): string[] => Array.from(document.querySelectorAll<HTMLElement>(q)).filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent ?? "");
      const pane = document.querySelector<HTMLElement>(".dt-pane")!;
      const head = document.querySelector<HTMLElement>(".tb-head")!;
      const last = head.lastElementChild!.getBoundingClientRect().right;
      return {
        names: cut('.tb-c[data-c="0"]'),
        heads: cut(".tb-tt"),
        empty: pane.parentElement!.clientWidth - pane.offsetWidth,
        gap: Math.round(head.getBoundingClientRect().right - last),
        past: Math.round(head.getBoundingClientRect().right - document.querySelector(".dt-bar")!.getBoundingClientRect().right),
      };
    });
    assert.deepEqual([got.names, got.heads], [[], []]);
    assert.ok(got.empty <= 20, `the page leaves ${got.empty}px beside it`);
    assert.ok(got.gap <= 2, `the columns stop ${got.gap}px short of the table`);
    // when the columns fit, the row lines end where the tabs line ends
    if (width >= 1280) assert.equal(got.past, 0);
    await h.close();
  });
}
