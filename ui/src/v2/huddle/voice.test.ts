// Voice: a huddle with one agent, on the line.
// @reads /ui/src/v2/huddle/model.ts
// @reads /ui/src/v2/huddle/line.ts
import assert from "node:assert/strict";
import test from "node:test";
import { closeBrowser, openSurface } from "../harness/browser.ts";

test.after(closeBrowser);

for (const width of [1280, 390]) {
  test(`at ${width} voice shows one agent on the line, what was said, and the way back`, async () => {
    const s = await openSurface("huddle", { view: "voice", size: { width, height: 800 } });
    await s.waitFor(".hd.vo .hd-p .ph");
    assert.equal(await s.count(".hd-p"), 1);
    assert.equal(await s.count(".hd-cap p"), 1);
    assert.match(await s.text(".hd-bar"), /Type instead\s*End/);
    assert.equal(await s.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await s.page.waitForFunction(() => (document.querySelector(".hd-faces canvas") as HTMLCanvasElement).width > 0);
    if (process.env["SHOTS_LINE"]) await s.page.screenshot({ path: `${process.env["SHOTS_LINE"]}-voice-${width}.png` });
    await s.click('[data-k="end"]');
    await s.waitFor("h2 >> text=Talk ended.");
    assert.equal(await s.count('[data-ha="again"]'), 1);
    assert.deepEqual(s.errors(), []);
    await s.close();
  });
}
