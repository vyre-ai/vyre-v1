// Where Home stands: the menu is at the top however little work there is, and Home over open windows has one background from top to bottom.
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { closeBrowser, openSurface } from "../harness/browser.ts";

after(closeBrowser);

for (const width of [1440, 1000, 420]) {
  test(`at ${width} the menu stands at the top, with one tile as with many`, async () => {
    const s = await openSurface("shell", { now: "2026-12-26T11:00:00Z", size: { width, height: 1100 } });
    try {
      await s.waitFor(".x7-tile");
      const top = () => s.page.evaluate(() => Math.round(document.querySelector(".x7-wall .x7-sh")!.getBoundingClientRect().top - document.querySelector(".sg-floor")!.getBoundingClientRect().top));
      const many = await top();
      await s.page.evaluate(() => Array.from(document.querySelectorAll(".x7-wgrid > *")).slice(1).forEach((e) => e.remove()));
      const one = await top();
      assert.equal(one, many, "the menu does not move when there is less under it");
      assert.ok(one <= 24, `the menu is ${one}px down the page`);
    } finally {
      await s.close();
    }
  });
}

test("Home over an open window is one plain colour, with no window drawn behind it and an arrow back", async () => {
  const s = await openSurface("shell", { now: "2026-12-26T11:00:00Z", size: { width: 1440, height: 900 } });
  try {
    await s.click(".x7-tile .x7-c2h");
    await s.waitFor(".sg.staged");
    await s.click(".x7-home");
    await s.waitFor(".sg.x7-over");
    const seen = await s.page.evaluate(() => {
      const sg = document.querySelector(".sg")!;
      const mark = sg.querySelector(".x7-home")!;
      const clear = (e: Element, part?: string): boolean => getComputedStyle(e, part).backgroundColor === "rgba(0, 0, 0, 0)";
      return {
        veil: getComputedStyle(sg, "::before").content,
        floor: clear(sg.querySelector(".sg-floor")!),
        dock: getComputedStyle(sg.querySelector(".sg-dockbar")!).backgroundImage,
        frames: sg.querySelectorAll(".x7-under, .x7-ghost7, .vn-stack").length,
        arrow: getComputedStyle(mark, "::before").maskImage !== "none",
        logo: Array.from(mark.children).map((e) => getComputedStyle(e).opacity).join(),
      };
    });
    assert.deepEqual({ ...seen, logo: /^(0,?)*$/.test(seen.logo) }, { veil: "none", floor: true, dock: "none", frames: 0, arrow: true, logo: true });
  } finally {
    await s.close();
  }
});
