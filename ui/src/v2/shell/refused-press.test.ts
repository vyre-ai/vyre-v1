// A press the server refuses says why, where the person can see it: also over the open catch-up. In a real browser.
// @reads /ui/src/v2/shell/tests/harness-entry.ts
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { closeBrowser, haveBrowser, open } from "./tests/harness.ts";
import type { Harness } from "./tests/harness.ts";
import { DRAFTS } from "./tests/shell-kit.ts";

const ok = await haveBrowser();
after(() => closeBrowser());
const t = (name: string, fn: () => Promise<void>) => test(name, { skip: ok ? false : "no Chromium on this machine" }, fn);

async function withShell(fn: (h: Harness) => Promise<void>, o: Parameters<typeof open>[0] = {}): Promise<void> {
  const h = await open(o);
  try {
    await fn(h);
    assert.deepEqual(h.errors, [], "no page errors");
  } finally {
    await h.close();
  }
}
/** The words are on top at their own middle: nothing lies over them. */
const seen = (h: Harness) => h.page.$eval(".x7-askn span", (e) => {
  const r = e.getBoundingClientRect();
  return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === e ? (e.textContent ?? "") : "covered";
});
const away = async (h: Harness): Promise<void> => {
  await h.page.click('[data-act="me"]');
  await h.page.click('.x7-acct .x7-awayb');
};
const catchup = { id: "dg1", asks: [], did: [{ id: "dg1:0", text: "Moved the call" }], changed: [] };

t("a refused Undo says why, over the catch-up, and the item can still be undone", () =>
  withShell(async (h) => {
    await away(h);
    await h.page.click('[data-act="away-toggle"]'); // back again: the catch-up opens
    await h.page.click('[data-act="undo"]');
    await h.page.waitForSelector(".x7-askn", { timeout: 2000 });
    assert.equal(await seen(h), "The server said no.");
    assert.equal(await h.page.$eval('[data-act="undo"]', (b) => (b as HTMLButtonElement).disabled), false);
  }, { reads: { "shell.catchup": catchup }, fail: ["shell.undo"] }));

t("a refused Away says why, and you are not shown as away", () =>
  withShell(async (h) => {
    await away(h);
    await h.page.waitForSelector(".x7-askn", { timeout: 2000 });
    assert.equal(await seen(h), "The server said no.");
    assert.equal(await h.page.$$eval('[data-act="away-toggle"]', (e) => e.length), 0);
  }, { fail: ["shell.away"] }));

t("a refused Hide this says why, and the line comes back", () =>
  withShell(async (h) => {
    await h.page.click('[data-act="ck-hide"]');
    await h.page.waitForSelector(".x7-askn", { timeout: 2000 });
    await h.page.waitForSelector('[data-act="ck-hide"]', { timeout: 2000 });
  }, { patch: DRAFTS, fail: ["shell.checklist.dismiss"] }));
