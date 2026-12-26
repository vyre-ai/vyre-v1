// A picture of each view of the goal surface, light and dark, from the sample provider, in headless Chrome. Run on the box: node ui/src/v2/goal/harness/shoot.mjs [outdir]. With --list it only prints the views.
// It bundles harness/entry.ts with esbuild, inlines the shared tokens and the surface's CSS into one page, and shoots each view. Nothing here ships.
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const views = [
  ["tile", "tile"],
  ["goal-overview", "goal"],
  ["goal-overview-open", "goal,open=all,open=spend,open=notes:mira"],
  ["goal-missed", "goal,missed"],
  ["goal-many", "goal,many"],
  ["goal-plan", "goal,tab=plan,open=check:v3"],
  ["goal-decisions", "goal,tab=board,open=b:f1"],
  ["goal-activity", "goal,tab=activity,open=full"],
  ["goal-activity-1440", "goal,tab=activity", 1440],
  ["goal-activity-420", "goal,tab=activity", 420],
  ["goal-activity-missed", `goal,missed,tab=activity,open=act:quiet:${Date.UTC(2026, 10, 10, 8)}`],
  ["goal-activity-missed-420", `goal,missed,tab=activity,open=act:quiet:${Date.UTC(2026, 10, 10, 8)}`, 420],
  ["goal-activity-missed-closed", "goal,missed,tab=activity"],
  ["goal-activity-missed-side-640", "goal,missed,tab=activity", 640],
  ["goal-plan-missed", "goal,missed,tab=plan"],
  ["plan-before-go", "plan,open=team,open=budget"],
  ["plan-after-go", "plan,go"],
];
if (process.argv[2] === "--list") {
  for (const [name, hash] of views) console.log(`${name}\t${hash}`);
  process.exit(0);
}
// Loaded here, so the list needs neither.
const { build } = await import("esbuild");
const { chromium } = await import("playwright-core");

const here = dirname(fileURLToPath(import.meta.url));
const v2 = join(here, "..", "..");
const out = process.argv[2] ?? join(here, "shots");
mkdirSync(out, { recursive: true });

const bundle = await build({ entryPoints: [join(here, "entry.ts")], bundle: true, write: false, format: "iife", target: "es2022" });
const js = bundle.outputFiles[0].text;
const css = readFileSync(join(v2, "tokens.css"), "utf8") + readFileSync(join(v2, "faces", "faces.css"), "utf8") + readFileSync(join(here, "..", "goal.css"), "utf8");
const page = `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;height:100%}body.tile #host{height:auto;max-width:620px;margin:0 auto;padding:40px 0}body.narrow.tile #host{max-width:300px}#host{height:100vh}${css}</style></head><body><div id="host"></div><script>${js}</script></body></html>`;
writeFileSync(join(out, "harness.html"), page);

const browser = await chromium.launch();
for (const theme of ["light", "dark"]) {
  for (const [name, hash, width = 1000] of views) {
    const p = await browser.newPage({ viewport: { width, height: name === "tile" ? 380 : 1500 } });
    await p.goto(`file://${join(out, "harness.html")}#${hash},${theme},still`);
    await p.waitForTimeout(300);
    await p.screenshot({ path: join(out, `${name}-${theme}.png`) });
    await p.close();
  }
}
await browser.close();
console.log("shots in", out);
