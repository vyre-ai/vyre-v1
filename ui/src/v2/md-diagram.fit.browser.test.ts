// The words of a diagram fit their boxes: it is measured in the app's page and shown in a frame of its own, so both must use one font.
import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import type { Browser } from "playwright-core";
import { diagramDoc, mermaidConfig } from "../stream/diagram-frame.ts";
import { rootFontCss } from "../theme/fonts.ts";

const MERMAID = fileURLToPath(new URL("../../../apps/app/public/vendor/mermaid/mermaid.min.js", import.meta.url));
const SOURCE = "flowchart LR\n  A[Day 1: 7 conditions, 6 tasks] --> B[Alina: admin Chrome login]";
const COLOURS = { dark: false, ink: "#0d0d0d", sunk: "#f2f2f2", line: "#a3a3a3", accent: "#0d0d0d", win: "#ffffff" };

const browser: Browser | null = await chromium.launch({ args: ["--no-sandbox"] }).catch(() => null);

test("a diagram is shown in the same font it was measured in, so no label is cut off", { skip: browser ? false : "no Chromium on this machine" }, async () => {
  try {
    const page = await browser!.newPage();
    // the app puts its own font on every foreignObject (theme/fonts.ts); the frame a diagram is shown in cannot see that rule
    await page.setContent(`<style>:root{--ui:serif}${rootFontCss()}</style><body></body>`);
    await page.addScriptTag({ path: MERMAID });
    const svg = await page.evaluate(
      async ([config, source]) => {
        const m = (globalThis as unknown as { mermaid: { initialize(o: unknown): void; render(id: string, s: string): Promise<{ svg: string }> } }).mermaid;
        m.initialize(config);
        return (await m.render("fit-1", source as string)).svg;
      },
      [mermaidConfig(COLOURS), SOURCE] as const,
    );
    const family = () => getComputedStyle(document.querySelector("foreignObject div")!).fontFamily;
    await page.evaluate((s) => void (document.body.innerHTML = s), svg);
    const measured = await page.evaluate(family);
    const frame = await browser!.newPage();
    await frame.setContent(diagramDoc(svg, false));
    const cut = await frame.evaluate(() =>
      Array.from(document.querySelectorAll("foreignObject"))
        .filter((f) => f.textContent?.trim())
        .map((f) => {
          const words = document.createRange();
          words.selectNodeContents(f.querySelector("div")!);
          return { text: f.textContent, words: words.getBoundingClientRect().width, box: f.getBoundingClientRect().width };
        })
        .filter((l) => l.words > l.box + 1),
    );
    assert.equal(await frame.locator("foreignObject").count() > 0, true, "the labels were found");
    assert.equal(await frame.evaluate(family), measured);
    assert.deepEqual(cut, []);
  } finally {
    await browser!.close();
  }
});
