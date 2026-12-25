// On a short screen the line at the foot sits under the buttons and scrolls with them: it never takes a press meant for one.
// Needs a Chromium (CHROME_BIN) and a web export (VYRE_APP_DIST); VYRE_REQUIRE_CHROME=1 makes a missing one a failure.
import test from "node:test";
import assert from "node:assert/strict";
import { PASSWORD, open, picture, step, type Page } from "./support/welcome-walk.ts";

const SIZES = [[320, 568], [360, 640], [375, 667], [390, 664], [390, 844], [420, 800], [1000, 640], [1280, 640], [1440, 720]] as const;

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

/** How many pixels of the foot line lie on top of a button: it can be pressable and still be unreadable. */
async function overlap(page: Page, sel: string): Promise<number> {
  return page.$eval(sel, (b) => {
    const a = b.getBoundingClientRect(), m = b.ownerDocument.querySelector(".wl-made")!.getBoundingClientRect();
    if (a.right <= m.left || m.right <= a.left) return 0;
    return Math.max(0, Math.round(Math.min(a.bottom, m.bottom) - Math.max(a.top, m.top)));
  });
}

test("the foot line covers no button, for one person and for a company, also with the error line showing", async (t) => {
  const w = await open(t);
  if (!w) return;
  const { page } = w;
  await page.goto(w.on);
  await step(page, "door");
  await page.click('.lay.on [data-v="new"]');
  await step(page, "you");
  await page.fill('.lay.on [data-k="name"]', "Ilian Ibarra");
  for (const who of ["solo", "company"]) {
    if (who === "company") {
      await page.click('.lay.on [data-a="menu"]');
      await page.click('.lay.on [data-v="company"]');
      await page.fill('.lay.on [data-k="co"]', "Ibarra Studio");
    }
    for (const error of [false, true]) {
      await page.fill('.lay.on [data-k="pw"]', error ? "abc" : PASSWORD);
      if (error) {
        await page.click('.lay.on [data-a="next"]');
        await page.getByText("at least 8 characters").first().waitFor();
      }
      for (const [width, height] of SIZES) {
        await page.setViewportSize({ width, height });
        const at = `${who}${error ? ", error showing" : ""}, ${width}x${height}`;
        await picture(page, `foot-${who}${error ? "-error" : ""}-${width}x${height}`);
        for (const a of ["next", "back"]) {
          assert.equal(await covered(page, `.lay.on [data-a="${a}"]`), 0, `${a}, ${at}`);
          assert.equal(await overlap(page, `.lay.on [data-a="${a}"]`), 0, `words over ${a}, ${at}`);
        }
        assert.equal(await covered(page, ".wl-by button"), 0, `Terms, ${at}`);
      }
    }
  }
  assert.deepEqual(w.broke, []);
});

test("the light and dark button turns the whole page, and the choice is still there after a reload", async (t) => {
  const w = await open(t);
  if (!w) return;
  const { page } = w;
  await page.goto(w.on);
  await step(page, "door");
  const ground = (): Promise<string> => page.$eval(".v2-welcome", (el) => {
    for (let n: typeof el | null = el; n; n = n.parentElement) {
      const c = n.ownerDocument.defaultView!.getComputedStyle(n).backgroundColor;
      if (c !== "rgba(0, 0, 0, 0)") return c;
    }
    return "none";
  });
  const before = await ground();
  await page.click('[data-a="sun"]');
  await page.waitForFunction(() => document.documentElement.getAttribute("data-theme") === "dark", undefined, { timeout: 8000 });
  const after = await ground();
  assert.notEqual(after, before);
  await page.reload();
  await step(page, "door");
  assert.equal(await ground(), after);
  assert.deepEqual(w.broke, []);
});
