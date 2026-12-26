// What the browser tests of the menu, the panels and back and forward share.
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { closeBrowser, haveBrowser, open } from "./harness.ts";
import type { Harness } from "./harness.ts";

const ok = await haveBrowser();
after(() => closeBrowser());
export const t = (name: string, fn: () => Promise<void>) => test(name, { skip: ok ? false : "no Chromium on this machine" }, fn);

export async function withShell(fn: (h: Harness) => Promise<void>, o: Parameters<typeof open>[0] = {}): Promise<void> {
  const h = await open(o);
  try {
    await fn(h);
    assert.deepEqual(h.errors, [], "no page errors");
  } finally {
    await h.close();
  }
}
export const texts = (h: Harness, sel: string) => h.page.$$eval(sel, (els) => els.map((e) => (e.textContent ?? "").trim()));
export const acts = (h: Harness) => h.page.evaluate(() => window.__shell.acts);
export const keys = (h: Harness) => h.page.$$eval(".sg-pane", (e) => e.map((x) => (x as HTMLElement).dataset.key));
export const openCalls = (h: Harness) => h.page.click('.x7-panel[data-id="calls"] .x7-pn');
export const through = (h: Harness, target: { kind: string; id?: string }) => h.page.evaluate((x) => window.__shell.ctxOf["room"]?.onOpen(x), target);
