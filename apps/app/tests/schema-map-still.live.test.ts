// The Records schema map stays still while a person presses on it: a card that is measured (or grows) between press and release must not move the button away. A real browser.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";

const req = createRequire(import.meta.url);
const at = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const { chromium } = req("playwright-core") as typeof import("playwright-core");
const browser = await chromium.launch({ args: ["--no-sandbox"] }).catch(() => null);
after(() => browser?.close());

const ENTRY = `
import { createRoot } from "react-dom/client";
import { SchemaDataProvider, SchemaMap } from "./index.ts";
import { createSampleSchema, northwind } from "./sample.ts";
const s = createSampleSchema(northwind, {});
createRoot(document.getElementById("root")).render(
  <SchemaDataProvider value={s.data}><SchemaMap details={s.details} /></SchemaDataProvider>);
`;

test("the schema map: nothing moves between press and release", { skip: browser ? false : "no Chromium on this machine" }, async () => {
  const built = await (req("esbuild") as typeof import("esbuild")).build({
    stdin: { contents: ENTRY, resolveDir: at("../src/places/records/schemamap"), loader: "tsx" },
    bundle: true,
    write: false,
    format: "iife",
    jsx: "automatic",
    alias: { "react-native": "react-native-web" },
    resolveExtensions: [".web.tsx", ".web.ts", ".web.js", ".tsx", ".ts", ".jsx", ".js", ".json"],
    loader: { ".js": "jsx", ".png": "dataurl", ".ttf": "dataurl" },
    define: { __DEV__: "false", "process.env.NODE_ENV": '"production"', "process.env.EXPO_OS": '"web"', global: "window" },
    logLevel: "silent",
  });
  const page = await browser!.newPage({ viewport: { width: 1200, height: 800 } });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.setContent('<div id="root" style="display:flex;width:1200px;height:800px"></div>');
  await page.addScriptTag({ content: built.outputFiles[0]!.text });
  const button = page.locator('[data-testid^="schema-more-"]').first();
  await button.waitFor({ timeout: 10000 });
  const frames = () => page.evaluate(() => new Promise<void>((r) => setTimeout(r, 200)));
  await frames();
  const before = (await button.boundingBox())!;
  await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
  await page.mouse.down();
  // every other card turns out much taller than guessed, while the button is held
  await button.evaluate((b) => {
    const mine = b.closest("[data-card]");
    for (const c of document.querySelectorAll<HTMLElement>("[data-card]")) if (c !== mine) c.style.minHeight = "900px";
  });
  await frames();
  const held = (await button.boundingBox())!;
  assert.deepEqual([held.x, held.y, held.width], [before.x, before.y, before.width], "the button stays where it was pressed");
  await page.mouse.up();
  await frames();
  assert.equal(await button.textContent(), "Show fewer", "the press counted");
  await page.close();
  assert.deepEqual(errors, []);
});
