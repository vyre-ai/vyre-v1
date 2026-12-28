// One component in a real Chromium, for what only a real pointer can show. The entry renders into #root; react-native is react-native-web, as in the app.
import { createRequire } from "node:module";
import path from "node:path";
import type { TestContext } from "node:test";
import type { Page } from "playwright-core";

const need = createRequire(import.meta.url);
const root = path.resolve(import.meta.dirname, "../..");

export async function openPage(t: TestContext, entry: string, opts: { touch?: boolean } = {}): Promise<Page | null> {
  const { chromium } = need("playwright-core") as typeof import("playwright-core");
  const esbuild = need("esbuild") as typeof import("esbuild");
  let browser;
  try {
    browser = await chromium.launch();
  } catch (e) {
    if (process.env["VYRE_REQUIRE_BROWSERS"]) throw e;
    t.skip("chromium is not installed");
    return null;
  }
  t.after(() => browser.close());
  const out = await esbuild.build({
    stdin: { contents: entry, resolveDir: root, loader: "js" },
    bundle: true,
    write: false,
    jsx: "automatic",
    alias: { "react-native": "react-native-web" },
    resolveExtensions: [".web.tsx", ".web.ts", ".web.js", ".tsx", ".ts", ".js", ".json"],
    define: { "process.env.NODE_ENV": `"production"`, __DEV__: "false", global: "window" },
  });
  const context = await browser.newContext(
    opts.touch ? { hasTouch: true, isMobile: true, viewport: { width: 420, height: 800 } } : { viewport: { width: 900, height: 700 } },
  );
  const page = await context.newPage();
  await page.setContent(`<!doctype html><div id="root" style="width:520px"></div>`);
  await page.addScriptTag({ content: out.outputFiles[0]!.text });
  return page;
}
