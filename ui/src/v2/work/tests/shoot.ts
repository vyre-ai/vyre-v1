// Pictures of every view and start token, from the harness page: node ui/src/v2/work/tests/shoot.ts <out dir>
// Each picture is the sample provider's page at 1280 by 800 (light and dark), to be compared by eye with the prototype's.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { buildPage } from "./page.ts";

const out = process.argv[2] ?? "/tmp/work-shots";
mkdirSync(out, { recursive: true });

const VIEWS: Array<[string, { view?: string; id?: string; start?: string[]; width?: number }]> = [
  ["work", { start: ["still"] }],
  ["ctl-me", { start: ["ctl=me", "still"] }],
  ["tab-2", { start: ["tab=2", "still"] }],
  ["tab-3", { start: ["tab=3", "still"] }],
  ["term", { start: ["term", "still"] }],
  ["term-done", { start: ["done", "still"] }],
  ["sleeptab", { start: ["sleeptab", "still"] }],
  ["asleep", { start: ["asleep", "still"] }],
  ["closed", { start: ["closed", "still"] }],
  ["signin", { id: "ads", start: ["signin", "still"] }],
  ["ads", { id: "ads", start: ["still"] }],
  ["web-pr", { id: "web", start: ["tab=2", "still"] }],
  ["list", { view: "list", start: ["still"] }],
  ["narrow", { width: 600, start: ["still"] }],
];

const { chromium } = await import("playwright-core");
const exe = process.env["CHROME_BIN"] || "/root/.cache/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-linux64/chrome-headless-shell";
const browser = await chromium.launch({ executablePath: exe, args: ["--no-sandbox"] });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
await page.setContent(await buildPage());
for (const theme of ["light", "dark"] as const) {
  for (const [name, o] of VIEWS) {
    await page.evaluate((x) => window.__boot(x), { view: "work", theme, ...o });
    await page.waitForSelector(".w-root, .w-list");
    await page.waitForTimeout(120);
    await page.screenshot({ path: join(out, `${name}-${theme}.png`) });
  }
}
await browser.close();
console.log("wrote", out);
