// The line everybody stands on in a huddle.
// @reads /ui/src/v2/huddle/line.ts
// @reads /ui/src/v2/huddle/model.ts
import assert from "node:assert/strict";
import test from "node:test";
import { closeBrowser, openSurface } from "../harness/browser.ts";
import { waveY } from "./line.ts";

test.after(closeBrowser);

test("the line is still at rest and moves only near the voice", () => {
  assert.equal(Math.abs(waveY(300, 300, 0, 1, 90)), 0);
  const near = Math.max(...Array.from({ length: 40 }, (_, i) => Math.abs(waveY(280 + i, 300, 16, 1, 90))));
  const far = Math.max(...Array.from({ length: 40 }, (_, i) => Math.abs(waveY(700 + i, 300, 16, 1, 90))));
  assert.ok(near > 6, String(near));
  assert.ok(far < 0.01, String(far));
});

for (const width of [1280, 390]) {
  test(`at ${width} everybody stands on a line and whoever speaks stands bigger`, async () => {
    const s = await openSurface("huddle", { size: { width, height: 900 } });
    await s.waitFor(".hd-p.on");
    await s.page.waitForFunction(() => /scale\(1\.2/.test((document.querySelector(".hd-p.on .ph") as HTMLElement | null)?.style.transform ?? ""));
    const seen = await s.page.evaluate(() => {
      const floor = document.querySelector(".hd-faces") as HTMLElement;
      const c = floor.querySelector("canvas")!;
      const d = c.width / floor.clientWidth;
      /* every face has line under its feet */
      const under = Array.from(floor.querySelectorAll<HTMLElement>(".hd-p")).map((p) => {
        const f = p.querySelector<HTMLElement>(".ph")!;
        const x = p.offsetLeft + f.offsetLeft + f.offsetWidth / 2;
        const y = p.offsetTop + f.offsetTop + f.offsetHeight;
        return c.getContext("2d")!.getImageData(x * d - 2, (y - 18) * d, 4, 40 * d).data.some((v, i) => i % 4 === 3 && v > 0);
      });
      return { under, others: Array.from(floor.querySelectorAll<HTMLElement>(".hd-p:not(.on) .ph")).map((f) => f.style.transform), wide: document.documentElement.scrollWidth - innerWidth };
    });
    assert.ok(seen.under.length >= 2 && seen.under.every(Boolean), JSON.stringify(seen.under));
    assert.ok(seen.others.every((t) => /scale\(1\)/.test(t)), seen.others.join());
    assert.ok(seen.wide <= 0, "nothing runs off the side");
    assert.deepEqual(s.errors(), []);
    if (process.env["SHOTS_LINE"]) await s.page.screenshot({ path: `${process.env["SHOTS_LINE"]}-${width}.png` });
    await s.close();
  });
}
