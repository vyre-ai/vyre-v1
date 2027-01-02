// A press held on the live picture while the panel draws itself again, in a real Chromium: the picture never leaves the page and the click still comes.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import * as esbuild from "esbuild";

const need = createRequire(import.meta.url);
const js = (await esbuild.build({ stdin: { contents: `export { graft } from "./graft.ts";`, resolveDir: import.meta.dirname, loader: "ts" }, bundle: true, write: false, format: "iife", globalName: "G", logLevel: "error" })).outputFiles[0]!.text;

test("a redraw around the picture keeps a held press, and draws the new page", async (t) => {
  const { chromium } = need("playwright-core") as typeof import("playwright-core");
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setContent(`<div id="root"><div class="w-root" data-wid="a"><div class="w-strip">one</div><div class="w-main"><div class="w-pg">old</div><div class="w-cap">was</div></div></div></div>`);
  await page.addScriptTag({ content: js });
  await page.evaluate(`
    window.root = document.getElementById("root");
    window.pic = document.createElement("button"); pic.style.cssText = "display:block;width:200px;height:100px";
    document.querySelector(".w-pg").append(pic);
    window.clicks = 0; pic.addEventListener("click", () => clicks++);
    window.gone = 0;
    new MutationObserver((all) => { for (const r of all) if ([...r.removedNodes].includes(pic)) gone++; }).observe(root, { childList: true, subtree: true });
  `);
  const box = (await page.locator("button").boundingBox())!;
  await page.mouse.move(box.x + 50, box.y + 50);
  await page.mouse.down();
  const done = await page.evaluate(`G.graft(root, '<div class="w-root" data-wid="b"><div class="w-strip">two</div><div class="w-main extra"><div class="w-pg">new</div><div class="w-cap">is</div></div></div>', pic)`);
  await page.mouse.up();
  assert.equal(done, true);
  assert.deepEqual(await page.evaluate("[clicks, gone]"), [1, 0]);
  assert.equal(await page.evaluate("root.innerHTML"), `<div class="w-root" data-wid="b"><div class="w-strip">two</div><div class="w-main extra"><div class="w-pg">new<button style="display: block; width: 200px; height: 100px;"></button></div><div class="w-cap">is</div></div></div>`);
  assert.equal(await page.evaluate(`G.graft(root, '<div class="w-list"></div>', pic)`), false, "no place for it: the caller draws the whole page");
  assert.equal(await page.evaluate("pic.isConnected"), true);
});
