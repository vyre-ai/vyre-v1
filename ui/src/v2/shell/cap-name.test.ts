// A project beside a file is a narrow window: its name must still be readable there.
import assert from "node:assert/strict";
import { t, withShell } from "./tests/shell-kit.ts";

t("in a window about 510 wide the project's name can be read, and is not cut to a letter and dots", () =>
  withShell(async (h) => {
    await h.page.click('.x7-panel[data-id="calls"] .x7-pn');
    for (const width of [500, 510, 560, 610, 630, 700, 750, 510, 700, 500]) { // back and forth, as a dragged line does
      await h.page.$eval(".sg-pane[data-kind=room7]", (e, w) => { (e as HTMLElement).style.cssText += `;flex:0 0 ${w}px;min-width:0;max-width:${w}px`; }, width);
      await h.page.evaluate("new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))"); // the window is measured after it changes size
      const [shown, whole] = await h.page.$eval(".x7-path [aria-current] bdi", (b) => [b.clientWidth, b.scrollWidth]);
      assert.ok(shown >= Math.min(whole, 110), `${width} wide: only ${shown} of ${whole} px of the name shows`);
    }
  }));
