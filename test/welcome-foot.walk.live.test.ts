// On a short screen the line at the foot sits under the buttons and scrolls with them: it never takes a press meant for one.
// Needs a Chromium (CHROME_BIN) and a web export (VYRE_APP_DIST); VYRE_REQUIRE_CHROME=1 makes a missing one a failure.
import test from "node:test";
import assert from "node:assert/strict";
import { PASSWORD, open, picture, step, type Page } from "./support/welcome-walk.ts";

const SIZES = [[390, 664], [390, 844], [420, 800], [1000, 640], [1280, 640], [1440, 720]] as const;

/** How many of 25 points on a button a press would not reach, after scrolling to it. */
async function covered(page: Page, sel: string): Promise<number> {
  await page.locator(sel).scrollIntoViewIfNeeded();
  return page.$eval(sel, (b) => {
    const r = b.getBoundingClientRect();
    let n = 0;
    for (let i = 1; i <= 5; i++) for (let j = 1; j <= 5; j++) {
      const hit = b.ownerDocument.elementFromPoint(r.left + (r.width * i) / 6, r.top + (r.height * j) / 6);
      if (!hit || !b.contains(hit)) n++;
    }
    return n;
  });
}

test("the foot line covers no button, for one person and for a company", async (t) => {
  const w = await open(t);
  if (!w) return;
  const { page } = w;
  await page.goto(w.on);
  await step(page, "door");
  await page.click('.lay.on [data-v="new"]');
  await step(page, "you");
  await page.fill('.lay.on [data-k="name"]', "Ilian Ibarra");
  await page.fill('.lay.on [data-k="pw"]', PASSWORD);
  for (const who of ["solo", "company"]) {
    if (who === "company") {
      await page.click('.lay.on [data-a="menu"]');
      await page.click('.lay.on [data-v="company"]');
      await page.fill('.lay.on [data-k="co"]', "Ibarra Studio");
    }
    for (const [width, height] of SIZES) {
      await page.setViewportSize({ width, height });
      await picture(page, `foot-${who}-${width}x${height}`);
      for (const a of ["next", "back"]) assert.equal(await covered(page, `.lay.on [data-a="${a}"]`), 0, `${a}, ${who}, ${width}x${height}`);
      assert.equal(await covered(page, ".wl-by button"), 0, `Terms, ${who}, ${width}x${height}`);
    }
  }
  assert.deepEqual(w.broke, []);
});
