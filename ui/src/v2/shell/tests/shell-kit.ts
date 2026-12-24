// What the shell's two browser test files share: a mounted shell that must end with no page errors, and a skip where the box has no Chromium.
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
/** A company whose projects are all still drafts: nothing is under way, so Home still shows the first steps. */
export const DRAFTS = Object.fromEntries(["calls", "ads", "web", "ab", "support", "inv", "partner", "brand"].map((id) => [id, { trend: "Draft" }]));
export const texts = (h: Harness, sel: string) => h.page.$$eval(sel, (els) => els.map((e) => (e.textContent ?? "").trim()));
