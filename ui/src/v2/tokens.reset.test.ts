// The base resets in tokens.css have zero specificity, so a surface's own class rule always wins over them (a primary button keeps its fill, a row keeps its padding).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const css = fs.readFileSync(path.join(HERE, "tokens.css"), "utf8");

test("every rule after the token blocks is under :where(.v2), never a bare .v2 selector", () => {
  const rest = css.slice(css.indexOf(":where(.v2"), css.indexOf("@media")); // the reduced-motion rule is !important on purpose
  const selectors = [...rest.matchAll(/(^|\})\s*([^{}@]+)\{/g)].map((m) => m[2]!.trim());
  assert.ok(selectors.length >= 10);
  for (const sel of selectors)
    for (const part of sel.split(/,(?![^(]*\))/)) {
      const p = part.trim();
      if (p.startsWith("from") || p.startsWith("to") || /^\d+%$/.test(p)) continue;
      assert.match(p, /^:where\(\.v2/, `selector ${p} must start with :where(.v2`);
    }
});

test("in a browser, a surface's class rule beats the button reset, input reset and the meter and dim classes", async () => {
  const { chromium } = await import("playwright-core");
  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  try {
    const page = await browser.newPage();
    await page.setContent(
      `<style>${css}
      .v2-x .primary{background:rgb(31,111,235);padding:0 16px;color:rgb(255,255,255)}
      .v2-x .row{padding:8px 12px}
      .v2-x .dim{color:rgb(1,2,3)}
      .v2-x .field{color:rgb(4,5,6)}</style>
      <div class="v2 v2-x"><button class="primary">Go</button><button class="row">Row</button><p class="dim">x</p><input class="field"></div>`,
    );
    const get = (sel: string, prop: string): Promise<string> =>
      page.$eval(sel, (el, p) => getComputedStyle(el).getPropertyValue(p as string), prop);
    assert.equal(await get(".primary", "background-color"), "rgb(31, 111, 235)");
    assert.equal(await get(".primary", "padding-left"), "16px");
    assert.equal(await get(".primary", "color"), "rgb(255, 255, 255)");
    assert.equal(await get(".row", "padding-top"), "8px");
    assert.equal(await get(".dim", "color"), "rgb(1, 2, 3)");
    assert.equal(await get(".field", "color"), "rgb(4, 5, 6)");
    // and the reset still applies where the surface says nothing
    await page.setContent(`<style>${css}</style><div class="v2"><button>Plain</button></div>`);
    assert.equal(await get("button", "padding-left"), "0px");
    assert.equal(await get("button", "background-color"), "rgba(0, 0, 0, 0)");
  } finally {
    await browser.close();
  }
});
