// The words of a diagram are never cut off, at any Text size, in Chrome's engine and in Safari's (the Mac app and the iPhone).
import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { chromium, webkit } from "playwright-core";
import type { Browser, BrowserType } from "playwright-core";
import { diagramDoc, mermaidConfig } from "../stream/diagram-frame.ts";
import { rootFontCss } from "../theme/fonts.ts";

const MERMAID = fileURLToPath(new URL("../../../apps/app/public/vendor/mermaid/mermaid.min.js", import.meta.url));
const SOURCE = `flowchart TD
  A[Alina: agency token or cli] -->|no message sent, task never made| B{Goal missed}
  B -->|yes, ask again tomorrow| C[Day 1: 7 conditions, 6 tasks]`;
const JOURNEY = "journey\n  section Morning\n    Agencytokenorcommandlineclientcredentials: 3: Alina";
const COLOURS = { dark: false, ink: "#0d0d0d", sunk: "#f2f2f2", line: "#a3a3a3", accent: "#0d0d0d", win: "#ffffff" };

/** Draws in the app's page at one Text size (settings-look.ts zooms the whole document), then shows it in the diagram's own frame. */
async function shown(browser: Browser, textSize: number, wider: string, source = SOURCE): Promise<{ lost: string[]; words: string }> {
  const page = await browser.newPage();
  await page.setContent(`<style>:root{--ui:serif}${rootFontCss()}</style><body></body>`);
  await page.addScriptTag({ path: MERMAID });
  const svg = await page.evaluate(
    async ([config, source, zoom]) => {
      document.documentElement.style.zoom = String(zoom);
      const m = (globalThis as unknown as { mermaid: { initialize(o: unknown): void; render(id: string, s: string): Promise<{ svg: string }> } }).mermaid;
      m.initialize(config);
      return (await m.render("fit-1", source as string)).svg;
    },
    [mermaidConfig(COLOURS), source, textSize] as const,
  );
  const frame = await browser.newPage();
  await frame.setContent(diagramDoc(svg, false));
  if (wider) await frame.addStyleTag({ content: `svg *{letter-spacing:${wider}!important}` });
  const out = await frame.evaluate((spread) => {
    const lost: string[] = [];
    // words in a page element are cut by their box when the box clips and is narrower than they are
    for (const box of Array.from(document.querySelectorAll("foreignObject"))) {
      const inner = box.firstElementChild;
      if (!inner || !box.textContent?.trim() || getComputedStyle(box).overflow === "visible") continue;
      const range = document.createRange();
      range.selectNodeContents(inner);
      if (range.getBoundingClientRect().width > box.getBoundingClientRect().width + 1) lost.push(box.textContent);
    }
    // plain picture text is never clipped; with the frame's own font it also stays inside its box
    if (!spread) {
      for (const node of Array.from(document.querySelectorAll("g.node"))) {
        const shape = node.querySelector("rect,polygon")?.getBoundingClientRect();
        for (const t of Array.from(node.querySelectorAll("text"))) {
          if (shape && t.getBoundingClientRect().width > shape.width + 1) lost.push(t.textContent ?? "");
        }
      }
    }
    return { lost, words: (document.querySelector("svg")!.textContent ?? "").replace(/\s+/g, "") };
  }, wider !== "");
  await page.close();
  await frame.close();
  return out;
}

const engines: [string, BrowserType][] = [["Chrome's engine", chromium], ["Safari's engine", webkit]];

for (const [name, type] of engines) {
  const browser = await type.launch(type === chromium ? { args: ["--no-sandbox"] } : {}).catch(() => null);

  test(`no word of a diagram is cut off in ${name}`, { skip: browser ? false : "this engine is not on this machine" }, async (t) => {
    t.after(() => browser!.close());
    for (const [textSize, wider] of [[1, ""], [0.85, ""], [1.25, ""], [1, "1px"]] as const) {
      const got = await shown(browser!, textSize, wider);
      const at = `text size ${textSize}${wider ? ", words wider in the frame than measured" : ""}`;
      assert.deepEqual(got.lost, [], at);
      for (const label of ["Alina: agency token or cli", "no message sent, task never made", "Goal missed", "yes, ask again tomorrow"]) {
        assert.ok(got.words.includes(label.replace(/\s+/g, "")), `${at}: "${label}" is in the drawing`);
      }
    }
    // a kind of diagram that still draws page elements: their words may spill past the box, and are never cut
    assert.deepEqual((await shown(browser!, 1, "2px", JOURNEY)).lost, [], "a journey with wider words");
  });
}
