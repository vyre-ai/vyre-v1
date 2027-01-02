// A window that was alone is cut to the mark outline at that size. When another opens to its left, it must lose the outline, or it stays short and clipped.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import * as esbuild from "esbuild";

const need = createRequire(import.meta.url);
const js = (await esbuild.build({ stdin: { contents: `export { createNotch } from "./notch.ts";`, resolveDir: import.meta.dirname, loader: "ts" }, bundle: true, write: false, format: "iife", globalName: "N" })).outputFiles[0]!.text;

test("only the window under the mark keeps the cut outline", async (t) => {
  const { chromium } = need("playwright-core") as typeof import("playwright-core");
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setContent(`<div id="root"><div class="sg"><button class="x7-home" style="position:absolute;left:0;top:0;width:44px;height:44px"></button><div class="sg-panes" style="display:flex;width:700px;height:400px"><article class="sg-pane" id="a" style="flex:1"></article></div></div></div>`);
  await page.addScriptTag({ content: js });
  const read = (id: string) => page.evaluate(`(()=>{const e=document.getElementById("${id}");return [e.style.clipPath !== "", e.classList.contains("vn-cut"), e.classList.contains("x7-notched"), !!e.querySelector(".vn-line")]})()`);
  await page.evaluate(`window.n = N.createNotch({ root: document.getElementById("root"), still: () => true, needs: () => 0 }); n.fit()`);
  assert.deepEqual(await read("a"), [true, true, true, true]);
  await page.evaluate(`const b = document.createElement("article"); b.className = "sg-pane"; b.id = "b"; b.style.flex = "1"; document.getElementById("a").before(b); n.fit()`);
  assert.deepEqual(await read("b"), [true, true, true, true]);
  assert.deepEqual(await read("a"), [false, false, false, false]);
});
