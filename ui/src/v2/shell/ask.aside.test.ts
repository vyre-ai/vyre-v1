// Setting an ask aside: the cross, the fold that keeps it, Bring back, and when the list is read. In a real browser.
// @reads /ui/src/v2/shell/tests/harness-entry.ts
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { closeBrowser, haveBrowser, open } from "./tests/harness.ts";
import type { Harness } from "./tests/harness.ts";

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
type Act = { a: string; input: unknown };
const acts = (h: Harness): Promise<Act[]> => h.page.evaluate(() => (window as unknown as { __shell: { acts: Act[] } }).__shell.acts);

const ASKS = [
  { id: "t1", project: "calls", by: "mira", text: "Send version 3 to 120 clinics?", detail: "Send version 3 to 120 clinics?", action: "Allow", waited: "40 min", kind: "approve" },
  { id: "t2", project: "calls", by: "mira", text: "Version 3 is ready for your look", action: "Looks good", kind: "work" },
];

t("the cross sets an ask aside without an answer, the fold keeps it, and Bring back returns it", () =>
  withShell(
    async (h) => {
      await h.page.click(".sg-need");
      await h.page.click('.sg-tray .dcard[data-id="t1"] [data-act="ask-aside"]');
      await h.page.waitForSelector(".sg-tray .x7-asidef");
      assert.deepEqual((await acts(h)).filter((a) => a.a !== "shell.look.run").map((a) => [a.a, a.input]), [["shell.aside.put", { ask: "t1" }]], "no yes and no no went out");
      assert.equal(await h.page.$$eval('.sg-tray .dcard[data-id="t1"]', (e) => e.length), 0);
      assert.equal(await h.page.$$eval('.sg-tray [data-act="ask-back"]', (e) => e.length), 0, "folded until it is opened");
      await h.page.click(".sg-tray .x7-asidef");
      assert.equal(await h.page.$eval(".sg-tray .x7-asidef", (e) => e.getAttribute("aria-expanded")), "true");
      await h.page.click('.sg-tray [data-act="ask-back"]');
      await h.page.waitForSelector('.sg-tray .dcard[data-id="t1"]');
      assert.deepEqual((await acts(h)).at(-1)?.input, { ask: "t1" });
      assert.equal((await acts(h)).at(-1)?.a, "shell.aside.back");
      assert.equal(await h.page.$$eval(".sg-tray .x7-asidef", (e) => e.length), 0, "nothing is aside, so no line");
    },
    { reads: { "shell.asks": ASKS, "shell.aside": [], "test.push shell.aside.put": { "shell.asks": [ASKS[1]], "shell.aside": [ASKS[0]] }, "test.push shell.aside.back": { "shell.asks": ASKS, "shell.aside": [] } } },
  ));

t("an ask that could not be set aside stays where it is", () =>
  withShell(
    async (h) => {
      await h.page.click(".sg-need");
      await h.page.click('.sg-tray .dcard[data-id="t1"] [data-act="ask-aside"]');
      await h.page.waitForFunction(() => !document.querySelector<HTMLButtonElement>('.sg-tray .dcard[data-id="t1"] [data-act="ask-aside"]')?.disabled);
      assert.equal(await h.page.$$eval('.sg-tray .dcard[data-id="t1"]', (e) => e.length), 1);
    },
    { reads: { "shell.asks": ASKS, "shell.aside": [] }, fail: ["shell.aside.put"] },
  ));

t("with nothing else waiting, Home says how many are set aside and opens them", () =>
  withShell(
    async (h) => {
      await h.page.waitForSelector(".x7-asidew");
      assert.equal(await h.page.$eval(".x7-asidew", (e) => e.textContent), "1 set aside");
      await h.page.click(".x7-asidew");
      await h.page.waitForSelector(".sg-tray .x7-asidef");
    },
    { reads: { "shell.asks": [], "shell.count.needs": { count: 0 }, "shell.aside": [ASKS[0]] } },
  ));

t("while something waits, the panel still brings what was set aside when it opens", () =>
  withShell(
    async (h) => {
      await h.page.click(".sg-need");
      await h.page.waitForSelector('.sg-tray .dcard[data-id="t2"]');
      await h.page.waitForSelector(".sg-tray .x7-asidef");
    },
    { reads: { "shell.asks": [ASKS[1]], "shell.aside": [ASKS[0]] } },
  ));

t("the number at the top follows the list by itself, whichever of the two lands last", () =>
  withShell(
    async (h) => {
      await h.page.click(".sg-need");
      assert.equal(await h.page.$eval(".sg-need b", (e) => e.textContent), "2");
      await h.page.click('.sg-tray .dcard[data-id="t1"] [data-act="ask-aside"]');
      await h.page.waitForSelector(".sg-tray .x7-asidef");
      assert.equal(await h.page.$eval(".sg-need b", (e) => e.textContent), "1");
    },
    { reads: { "shell.count.needs": { count: 2 }, "shell.asks": ASKS, "shell.aside": [], "test.push shell.aside.put": { "shell.asks": [ASKS[1]], "shell.aside": [ASKS[0]] } } },
  ));
