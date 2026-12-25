// The button check tries a button that did nothing once more, on the screen opened again, before it calls it dead. A real browser and a tiny page.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test, { after } from "node:test";
import { judged, rescued } from "./dead-buttons.mjs";
import { install } from "./page-side.mjs";

const { chromium } = createRequire(import.meta.url)("playwright-core") as typeof import("playwright-core");
const browser = await chromium.launch({ args: ["--no-sandbox"] }).catch(() => null);
after(() => browser?.close());

async function judge(script: string) {
  const ctx = await browser!.newContext();
  await ctx.addInitScript(install);
  const page = await ctx.newPage();
  let loads = 0;
  let presses = 0;
  await page.exposeFunction("pressed", () => ++presses);
  const open = async () => {
    await page.setContent(`<main data-testid="shell"><button data-dbg-i="1">Go</button></main>`);
    await page.evaluate(install);
    await page.evaluate(`window.loads = ${++loads}; let here = 0; const b = document.querySelector("button"); const show = () => document.body.append("done"); b.onclick = async () => { here++; await window.pressed(); ${script} }`);
    return true;
  };
  await open();
  const w = { page, net: [], logs: [] as { t: number; text: string }[], events: [], inflight: new Map() };
  page.on("console", (m) => m.type() === "error" && w.logs.push({ t: Date.now() + 1000, text: m.text() }));
  const before = rescued.again;
  const r = await judged(w as never, { i: 1, label: "Go" } as never, null, false, open);
  await ctx.close();
  return { r: r as { alive?: boolean; dead?: boolean }, presses, again: rescued.again - before };
}
const t = (name: string, fn: () => Promise<void>) => test(name, { skip: browser ? false : "no Chromium on this machine" }, fn);

t("a press lost on a screen not ready for it: it works on the screen opened again, and that is said", async () => {
  const { r, presses, again } = await judge("if (window.loads > 1) show()");
  assert.equal(r.alive, true);
  assert.equal(presses, 2);
  assert.equal(again, 1);
});
t("a button that only works on a second press is still dead", async () => {
  const { r, again } = await judge("if (here > 1) show()");
  assert.equal(r.dead, true);
  assert.equal(again, 0);
});
t("an answer that comes late is seen before anything is pressed again", async () => {
  const { r, presses } = await judge("setTimeout(show, 1900)");
  assert.equal(r.alive, true);
  assert.equal(presses, 1);
});
t("a button that does nothing is still dead", async () => {
  const { r, presses } = await judge("");
  assert.equal(r.dead, true);
  assert.equal(presses, 2);
});
t("a press that logs an error is dead at once", async () => {
  const { r, presses } = await judge("console.error('boom')");
  assert.equal(r.dead, true);
  assert.equal(presses, 1);
});
