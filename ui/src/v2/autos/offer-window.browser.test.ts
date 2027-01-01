// The offer above the Automations list stands in the page, under the headline, also in a window of the shell (whose own root is classed .sg).
// @reads /ui/src/v2/shell/shell.css
// @reads /ui/src/v2/autos/autos.css
import test from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";

test.after(closeBrowser);


for (const theme of ["light", "dark"] as const)
  for (const width of [1440, 800])
    test(`the offer is under the headline in a window at ${width}px in ${theme}`, async () => {
      const s = await openSurface("shell", { now: "2026-12-17T09:00:00Z", size: { width, height: 800 }, theme });
      await s.click(".sg-space");
      await s.click(".x7-navm [data-k=autos]");
      await s.waitFor(".v2-autos h1");
      await s.page.waitForFunction((() => !!document.querySelector(".v2-autos section[aria-label=Suggestion]")) as () => unknown);
      const at = await s.page.evaluate(() => {
        const offer = document.querySelector(".v2-autos section[aria-label=Suggestion]")!;
        const o = offer.getBoundingClientRect();
        const h = offer.closest(".v2-autos")!.querySelector("h1")!.getBoundingClientRect();
        return { top: o.top, headline: h.bottom, position: getComputedStyle(offer).position };
      });
      assert.equal(at.position, "static", JSON.stringify(at));
      assert.ok(at.top >= at.headline, JSON.stringify(at));
    });
