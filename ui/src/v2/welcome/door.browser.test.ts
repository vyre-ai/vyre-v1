// The words under each door are part of the door: a press on them must reach it.
// @reads /ui/src/v2/welcome/welcome.css
// @reads /ui/src/v2/welcome/steps.css
import test from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";

test.after(closeBrowser);

for (const size of [{ width: 1440, height: 900 }, { width: 420, height: 900 }])
  test(`on the first screen the words under a door open it too, at ${size.width} wide`, async () => {
    const s = await openSurface("welcome", { size });
    await s.waitFor(".wl-dr .wl-t");
    const missed = await s.page.evaluate(() =>
      Array.from(document.querySelectorAll<HTMLElement>(".wl-dr .wl-t") as ArrayLike<HTMLElement>)
        .filter((words) => {
          const r = words.getBoundingClientRect();
          return document.elementFromPoint(r.left + r.width / 2, r.top + 10)?.closest(".wl-dr") !== words.closest(".wl-dr");
        })
        .map((words) => words.textContent),
    );
    assert.deepEqual(missed, []);
    await s.close();
  });
