// A picture of one surface on the sample provider.
//   node ui/src/v2/harness/shoot.mjs --mod chat [--view home] [--id x] [--theme dark] [--start a,b] [--size 1280x800] [--out chat.png] [--wait .sel] [--click .sel] [--text]
//   node ui/src/v2/harness/shoot.mjs --list
// Exit 1 when the surface does not mount or the page logs an error. --text also prints the page's visible text.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "./build.ts";

const argv = process.argv.slice(2);
const flag = (n) => argv.includes(`--${n}`);
const val = (n, d) => (argv.includes(`--${n}`) ? argv[argv.indexOf(`--${n}`) + 1] : d);
const all = (n) => argv.flatMap((a, i) => (a === `--${n}` ? [argv[i + 1]] : []));

const built = await build();
if (flag("list")) {
  console.log(built.surfaces.join("\n") || "no surfaces yet");
  process.exit(0);
}
const mod = val("mod");
if (!mod) {
  console.error(
    "usage: node ui/src/v2/harness/shoot.mjs --mod <name> [--view v] [--id i] [--theme light|dark] [--start a,b] [--size WxH] [--out file.png]",
  );
  process.exit(2);
}
const [w, h] = val("size", "1280x800").split("x").map(Number);
const q = new URLSearchParams({ mod, theme: val("theme", "light") });
for (const k of ["view", "id", "start"]) if (val(k)) q.set(k, val(k));
const out = path.resolve(val("out", `${mod}-${val("view", "default")}-${val("theme", "light")}.png`));

const { chromium } = await import("playwright-core");
const browser = await chromium.launch({ args: ["--no-sandbox"] });
let failed = false;
try {
  const ctx = await browser.newContext({
    viewport: { width: w, height: h },
    deviceScaleFactor: 1,
    reducedMotion: "reduce",
    colorScheme: val("theme", "light") === "dark" ? "dark" : "light",
  });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => ((failed = true), console.error("page error:", e.message)));
  page.on("console", (m) => m.type() === "error" && ((failed = true), console.error("console error:", m.text())));
  await page.goto(`file://${built.html}?${q}`);
  await page.waitForFunction(() => window.__v2 && window.__v2.ready, null, { timeout: 15000 });
  const err = await page.evaluate(() => window.__v2.error);
  if (err) {
    failed = true;
    console.error("harness:", err);
  }
  for (const sel of all("click")) await page.click(sel, { timeout: 5000 });
  if (val("wait")) await page.waitForSelector(val("wait"), { timeout: 10000 });
  if (all("click").length || val("wait")) await page.waitForTimeout(150);
  await page.screenshot({ path: out });
  if (flag("text")) console.log(await page.evaluate(() => document.body.innerText));
  console.log(`${failed ? "FAILED" : "ok"} ${out}`);
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
