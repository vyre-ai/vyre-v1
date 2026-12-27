// The first screen: the words under a door press it, as the drawing above them does.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import type { Browser } from "playwright-core";
import type { Came } from "./tests/door-entry.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const css = (f: string): string => fs.readFileSync(path.join(here, f), "utf8").replace(/^@import.*$/gm, "");
let browser: Browser | null = null;
after(async () => { await browser?.close(); });

test("pressing the words Start fresh goes on, on a phone and on a computer", async () => {
  browser = await chromium.launch({ args: ["--no-sandbox"] });
  const script = (await build({ entryPoints: [path.join(here, "tests/door-entry.ts")], bundle: true, write: false, format: "iife", target: "es2022" })).outputFiles[0]!.text;
  for (const size of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
    const page = await browser.newPage({ viewport: size, reducedMotion: "reduce" });
    page.setDefaultTimeout(4000);
    await page.setContent(`<style>html,body{margin:0}${css("../tokens.css")}${css("../faces/faces.css")}${css("steps.css")}${css("welcome.css")}</style><div id="app" class="v2" style="height:100vh"></div>`);
    await page.addScriptTag({ content: script });
    await page.evaluate(() => window.openDoor());
    await page.getByText("Start fresh").click();
    await page.waitForSelector(".v2-welcome[data-step=you]");
    const came: Came = await page.evaluate(() => window.__came);
    assert.equal(came, "new", `${size.width} wide`);
    await page.close();
  }
});
