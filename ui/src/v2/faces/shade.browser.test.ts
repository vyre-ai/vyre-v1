// The shading of a face stays inside its body, also when another face of the same shape sits on a hidden part of the screen. Read from the painted pixels in Chromium and in WebKit (the Mac app is WebKit).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { faceSvg } from "./draw.ts";

const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "faces.css"), "utf8");
const SIZES = [32, 176];
/** True when some shading is painted and none of it lies outside the body's box. */
const trimmed = async ({ png }: { png: string }): Promise<boolean> => {
  const img = new Image();
  img.src = `data:image/png;base64,${png}`;
  await img.decode();
  const c = document.createElement("canvas");
  c.width = img.width;
  c.height = img.height;
  const g = c.getContext("2d")!;
  g.drawImage(img, 0, 0);
  const data = g.getImageData(0, 0, c.width, c.height).data;
  const body = document.querySelector("div:last-of-type .b")!.getBoundingClientRect();
  let inside = 0;
  let outside = 0;
  for (let y = 0; y < c.height; y++)
    for (let x = 0; x < c.width; x++) {
      const i = (y * c.width + x) * 4;
      if (!(data[i]! > 200 && data[i + 1]! < 190 && data[i + 2]! < 190)) continue;
      if (x < body.left - 1 || x > body.right + 1 || y < body.top - 1 || y > body.bottom + 1) outside++;
      else inside++;
    }
  return inside > 0 && outside === 0;
};
const face = (size: number): string => `<span class="v2-faces" style="width:${size}px;height:${size}px">${faceSvg("otto", size, "idle")}</span>`;
/** Only the shading painted, in pure red: the body is hidden, so any red is shading. `before` is what stands earlier on the page. */
const sheet = (size: number, before: string): string =>
  `<!doctype html><style>${css}body{margin:0;background:#fff}.v2-faces .vf-b *,.v2-faces .sh{visibility:hidden}.v2-faces .vf-b>g>ellipse.s{visibility:visible;fill:#f00!important}</style>` +
  `${before}<div style="padding:60px">${face(size)}</div>`;

/** A CI job names the engines it must have in VYRE_REQUIRE_BROWSERS; elsewhere an engine that is not installed is left out. */
const required = (engine: string): boolean => (process.env["VYRE_REQUIRE_BROWSERS"] ?? "").split(",").some((x) => ["1", engine].includes(x.trim()));

for (const engine of ["chromium", "webkit"] as const) {
  test(`${engine}: the shading is trimmed to the body after a hidden face of the same shape`, async (t) => {
    const playwright = await import("playwright-core");
    const browser = await playwright[engine].launch().catch((e: Error) => {
      if (required(engine) || !e.message.includes("Executable doesn\x27t exist")) throw e;
      return null;
    });
    if (!browser) return t.skip("this engine is not on this machine");
    try {
      const page = await (await browser.newContext({ viewport: { width: 320, height: 320 } })).newPage();
      for (const size of SIZES) {
        await page.setContent(sheet(size, ""));
        const alone = await page.screenshot();
        await page.setContent(sheet(size, `<div style="display:none">${face(size)}</div>`));
        const after = await page.screenshot();
        assert.ok(await page.evaluate(trimmed, { png: after.toString("base64") }), `${size}px: the shading spills past the body`);
        assert.ok(alone.equals(after), `${size}px: the shading changed when a hidden face of the same shape came first`);
      }
    } finally {
      await browser.close();
    }
  });
}
