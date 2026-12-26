// The ring round a working face: one arc, on the face's own centre, at every size, also inside a zoomed box. Read from the painted pixels in Chromium and in WebKit (the Mac app's engine).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { faceSvg } from "./draw.ts";

const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "faces.css"), "utf8");
const SIZES = [19, 32, 97, 176];
const ZOOMS = [1, 0.55];
const TURNS = [0, 0.3, 0.7];
const PERIOD = 2.4;

/** The arc painted pure red, everything else of the face hidden, the turn held still at one point. */
const sheet = (size: number, zoom: number, turn: number): string =>
  `<!doctype html><style>${css}body{margin:0;background:#fff}.v2-faces .vf-arc{stroke:#f00!important}.v2-faces .vf-b,.v2-faces .vf-tr{visibility:hidden}` +
  `.v2-faces .vf-sp{animation-delay:${-turn * PERIOD}s!important;animation-play-state:paused!important}</style>` +
  `<div style="padding:60px"><span style="display:inline-block;zoom:${zoom}"><span class="v2-faces" style="width:${size}px;height:${size}px">${faceSvg("nova", size, "working")}</span></span></div>`;

/** A CI job names the engines it must have in VYRE_REQUIRE_BROWSERS; elsewhere an engine that is not installed is left out. */
const required = (engine: string): boolean => (process.env["VYRE_REQUIRE_BROWSERS"] ?? "").split(",").some((x) => ["1", engine].includes(x.trim()));

for (const engine of ["chromium", "webkit"] as const) {
  test(`${engine}: a working face has one arc, centred on the face, at every size and zoom`, async (t) => {
    const playwright = await import("playwright-core");
    const browser = await playwright[engine].launch().catch((e: Error) => {
      if (required(engine) || !e.message.includes("Executable doesn\x27t exist")) throw e;
      return null;
    });
    if (!browser) return t.skip("this engine is not on this machine");
    try {
      const page = await (await browser.newContext({ viewport: { width: 320, height: 320 }, deviceScaleFactor: 2 })).newPage();
      const bad: string[] = [];
      for (const size of SIZES)
        for (const zoom of ZOOMS)
          for (const turn of TURNS) {
            await page.setContent(sheet(size, zoom, turn));
            const box = await page.evaluate(() => {
              const r = document.querySelector(".vf-svg")!.getBoundingClientRect();
              return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width };
            });
            const png = (await page.screenshot()).toString("base64");
            const seen = await page.evaluate(
              async ({ png, box }) => {
                const img = new Image();
                img.src = `data:image/png;base64,${png}`;
                await img.decode();
                const c = document.createElement("canvas");
                c.width = img.width;
                c.height = img.height;
                const g = c.getContext("2d")!;
                g.drawImage(img, 0, 0);
                const data = g.getImageData(0, 0, c.width, c.height).data;
                const red = (x: number, y: number): boolean => {
                  const i = (Math.round(y * 2) * c.width + Math.round(x * 2)) * 4;
                  return data[i]! > 200 && data[i + 1]! < 190 && data[i + 2]! < 190;
                };
                // the ring is 49 of the drawing's 100 units from its centre; look a pixel to each side
                const radius = box.w * 0.49;
                const on = Array.from({ length: 180 }, (_, k) => {
                  const a = (k * Math.PI) / 90;
                  return [-1, -0.5, 0, 0.5, 1].some((d) => red(box.x + (radius + d) * Math.cos(a), box.y + (radius + d) * Math.sin(a)));
                });
                const runs = on.filter((v, k) => v && !on[(k + 179) % 180]).length;
                let off = 0;
                for (let y = 0; y < c.height; y++)
                  for (let x = 0; x < c.width; x++)
                    if (data[y * c.width * 4 + x * 4]! > 200 && data[y * c.width * 4 + x * 4 + 1]! < 190 && Math.abs(Math.hypot(x / 2 - box.x, y / 2 - box.y) - radius) > 2.5) off++;
                return { runs, share: on.filter(Boolean).length / 180, off };
              },
              { png, box },
            );
            if (seen.runs !== 1 || seen.share < 0.1 || seen.share > 0.3 || seen.off > 0) bad.push(`${size}px zoom ${zoom} turn ${turn}: ${JSON.stringify(seen)}`);
          }
      assert.deepEqual(bad, []);
    } finally {
      await browser.close();
    }
  });
}
