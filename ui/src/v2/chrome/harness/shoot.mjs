// A picture of each view of the Chrome surface at side widths 400 and 480, light and dark. Run on the box: node ui/src/v2/chrome/harness/shoot.mjs [outdir]
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright-core";

const here = dirname(fileURLToPath(import.meta.url));
const v2 = join(here, "..", "..");
const out = process.argv[2] ?? join(here, "shots");
mkdirSync(out, { recursive: true });
const js = (await build({ entryPoints: [join(here, "entry.ts")], bundle: true, write: false, format: "iife", target: "es2022" })).outputFiles[0].text;
const css = readFileSync(join(v2, "tokens.css"), "utf8") + readFileSync(join(here, "..", "chrome.css"), "utf8");
const page = `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;height:100%}#host{height:100vh}${css}</style></head><body><div id="host"></div><script>${js}</script></body></html>`;
writeFileSync(join(out, "harness.html"), page);
const views = [["side", "side"], ["threads", "side,threads"], ["overview", "side,overview"], ["spent", "side,spent"], ["capsule", "capsule"]];
const browser = await chromium.launch();
for (const w of [400, 480])
  for (const theme of ["light", "dark"])
    for (const [name, hash] of views) {
      const p = await browser.newPage({ viewport: { width: w, height: name === "capsule" ? 90 : 760 } });
      await p.goto(`file://${join(out, "harness.html")}#${hash},${theme}`);
      await p.waitForTimeout(250);
      await p.screenshot({ path: join(out, `${name}-${w}-${theme}.png`) });
      await p.close();
    }
await browser.close();
console.log("shots in", out);
