// A picture of each view of the goal surface, light and dark, from the sample provider, in headless Chrome. Run on the box: node ui/src/v2/goal/harness/shoot.mjs [outdir]
// It bundles harness/entry.ts with esbuild, inlines the shared tokens and the surface's CSS into one page, and shoots each view. Nothing here ships.
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright-core";

const here = dirname(fileURLToPath(import.meta.url));
const v2 = join(here, "..", "..");
const out = process.argv[2] ?? join(here, "shots");
mkdirSync(out, { recursive: true });

const bundle = await build({
  entryPoints: [join(here, "entry.ts")],
  bundle: true,
  write: false,
  format: "iife",
  target: "es2022",
});
const js = bundle.outputFiles[0].text;
const css =
  readFileSync(join(v2, "tokens.css"), "utf8") +
  readFileSync(join(v2, "faces", "faces.css"), "utf8") +
  readFileSync(join(here, "..", "goal.css"), "utf8");
const page = `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;height:100%}body.tile #host{height:auto;max-width:620px;margin:0 auto;padding:40px 0}body.narrow.tile #host{max-width:300px}#host{height:100vh}${css}</style></head><body><div id="host"></div><script>${js}</script></body></html>`;
writeFileSync(join(out, "harness.html"), page);

const views = [
  ["tile", "tile"],
  ["goal-overview", "goal"],
  ["goal-overview-open", "goal,open=all,open=spend,open=notes:mira"],
  ["goal-missed", "goal,missed"],
  ["goal-many", "goal,many"],
  ["goal-plan", "goal,tab=plan,open=check:v3"],
  ["goal-decisions", "goal,tab=board,open=b:f1"],
  ["goal-activity", "goal,tab=activity"],
  ["plan-before-go", "plan,open=team,open=budget"],
  ["plan-after-go", "plan,go"],
];
const browser = await chromium.launch();
for (const theme of ["light", "dark"]) {
  for (const [name, hash] of views) {
    const p = await browser.newPage({ viewport: { width: 900, height: name === "tile" ? 380 : 1000 } });
    await p.goto(`file://${join(out, "harness.html")}#${hash},${theme},still`);
    await p.waitForTimeout(300);
    await p.screenshot({ path: join(out, `${name}-${theme}.png`) });
    await p.close();
  }
}
await browser.close();
console.log("shots in", out);
