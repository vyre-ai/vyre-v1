// What waits for your yes: the need-you card, Approve, No, and a used-up limit. In a real browser.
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
const texts = (h: Harness, sel: string) => h.page.$$eval(sel, (els) => els.map((e) => (e.textContent ?? "").trim()));
const acts = (h: Harness) => h.page.evaluate(() => window.__shell.acts);
const keys = (h: Harness) => h.page.$$eval(".sg-pane", (e) => e.map((x) => (x as HTMLElement).dataset["key"]));

const ASKS = [
  { id: "t1", project: "calls", by: "mira", text: "Send version 3 to 120 clinics?", detail: "Send version 3 to 120 clinics?", action: "Approve", waited: "40 min", kind: "approve" },
  { id: "t2", project: "calls", by: "mira", text: "Version 3 is ready for your look", action: "Approve", kind: "work" },
];

t("Approve picks the call by the task's kind: a held act is answered, a work hand-in is decided", () =>
  withShell(
    async (h) => {
      await h.page.click(".sg-need");
      await h.page.click('.sg-tray .dcard[data-id="t1"] .wkp');
      await h.page.click('.sg-tray .dcard[data-id="t2"] .wkp');
      const names = (await acts(h)).filter((a) => a.a === "shell.approve" || a.a === "shell.decide");
      assert.deepEqual(names.map((a) => [a.a, (a.input as { ask: string }).ask]), [["shell.approve", "t1"], ["shell.decide", "t2"]]);
    },
    { reads: { "shell.asks": ASKS } },
  ));

t("when the server refuses an approval, its sentence shows (not nothing)", () =>
  withShell(
    async (h) => {
      await h.page.click(".sg-need");
      await h.page.click('.sg-tray .dcard[data-id="t1"] .wkp');
      await h.page.waitForSelector(".x7-askn");
      assert.deepEqual(await texts(h, ".x7-askn span"), ["The server said no."]);
    },
    { reads: { "shell.asks": ASKS }, fail: ["shell.approve"] },
  ));

t("the need-you card says it once: no repeated line under the question, no project line that repeats it, no '1 of 1'", () =>
  withShell(
    async (h) => {
      await h.page.click(".sg-need");
      const one = '.sg-tray .dcard[data-id="t1"]';
      assert.equal(await h.page.$$eval(`${one} .cost`, (e) => e.length), 1, "only the wait line, which adds something");
      assert.ok(!(await texts(h, `${one} .cost`))[0]?.includes("Send version 3 to 120 clinics?"), "the question is not said again");
      assert.equal(await h.page.$$eval(".sg-tray .dn-pos", (e) => e.length), 2, "two asks: positions shown");
    },
    { reads: { "shell.asks": ASKS } },
  ));

t("the card says yes or no: Approve is primary, No is secondary, and there is no Open button (pressing the card opens it)", () =>
  withShell(
    async (h) => {
      await h.page.click(".sg-need");
      assert.deepEqual(await texts(h, '.sg-tray .dcard[data-id="t1"] .nacts button'), ["Approve", "No"]);
      assert.ok(await h.page.$eval('.sg-tray .dcard[data-id="t1"] .nacts button:first-child', (e) => e.classList.contains("wkp")), "Approve is the primary");
      await h.page.click('.sg-tray .dcard[data-id="t1"] .dc-t b');
      assert.deepEqual(await keys(h), ["room.calls"], "the card's body opens its project");
    },
    { reads: { "shell.asks": ASKS } },
  ));

t("No says no through tasks.act (a held act) or tasks.decide (a work hand-in), and a refusal shows the server's sentence", () =>
  withShell(
    async (h) => {
      await h.page.click(".sg-need");
      await h.page.click('.sg-tray .dcard[data-id="t1"] [data-act="reject"]');
      await h.page.click('.sg-tray .dcard[data-id="t2"] [data-act="reject"]');
      const no = (await acts(h)).filter((a) => a.a === "shell.reject" || a.a === "shell.decide.reject");
      assert.deepEqual(no.map((a) => [a.a, (a.input as { ask: string }).ask]), [["shell.reject", "t1"], ["shell.decide.reject", "t2"]]);
      assert.equal("note" in (no[0]!.input as object), false, "nobody wrote a reason, so none is sent");
      await h.page.waitForSelector(".x7-askn");
      assert.deepEqual(await texts(h, ".x7-askn span"), ["The server said no."]);
    },
    { reads: { "shell.asks": ASKS }, fail: ["shell.reject"] },
  ));

const LIMIT = [{ id: "t9", project: "", text: "Ben hit their daily limit", detail: "Used 40 of 40 turns.", action: "Raise once", kind: "unblock", yes: { key: "resolved", label: "Raise once" }, no: { key: "cannot", label: "Stop" } }];
t("a used-up limit says Raise once and Stop, with what was used, and each button sends its own answer", () =>
  withShell(
    async (h) => {
      await h.page.click(".sg-need");
      const card = '.sg-tray .dcard[data-id="t9"]';
      assert.deepEqual(await texts(h, `${card} .nacts button`), ["Raise once", "Stop"]);
      assert.deepEqual(await texts(h, `${card} .cost`), ["Used 40 of 40 turns."]);
      await h.page.click(`${card} [data-act="approve"]`);
      await h.page.click(`${card} [data-act="reject"]`);
      const sent = (await acts(h)).filter((a) => a.a === "shell.approve" || a.a === "shell.reject");
      assert.deepEqual(sent.map((a) => [a.a, a.input]), [["shell.approve", { ask: "t9", key: "resolved" }], ["shell.reject", { ask: "t9", note: "Stop", key: "cannot" }]]);
    },
    { reads: { "shell.asks": LIMIT } },
  ));

t("the card shows the hold's sentence whole, wrapping, never cut", () =>
  withShell(
    async (h) => {
      const long = "Dana Kim at Tidewater Clinic asks you to let the Assistant send the price list to everyone, the default list included, before Friday at nine.";
      await h.page.click(".sg-need");
      const b = '.sg-tray .dcard .dc-t b';
      assert.equal((await texts(h, b))[0], long);
      const css = await h.page.$eval(b, (e) => ({ ws: getComputedStyle(e).whiteSpace, to: getComputedStyle(e).textOverflow, of: getComputedStyle(e).overflow }));
      assert.equal(css.ws, "normal");
      assert.notEqual(css.to, "ellipsis");
      assert.equal(await h.page.$eval(b, (e) => e.scrollWidth <= e.clientWidth + 1), true, "nothing runs past its box");
    },
    { reads: { "shell.asks": [{ id: "t9", project: "calls", by: "mira", text: "Dana Kim at Tidewater Clinic asks you to let the Assistant send the price list to everyone, the default list included, before Friday at nine.", action: "Approve", kind: "approve" }] } },
  ));

t("a single ask has no '1 of 1'", () =>
  withShell(
    async (h) => {
      await h.page.click(".sg-need");
      assert.equal(await h.page.$$eval(".sg-tray .dn-pos", (e) => e.length), 0);
    },
    { reads: { "shell.asks": [ASKS[0]] } },
  ));

t("an ask that several people can answer has no cross", () =>
  withShell(
    async (h) => {
      await h.page.click(".sg-need");
      assert.equal(await h.page.$$eval('.sg-tray .dcard[data-id="t1"] [data-act="ask-aside"]', (e) => e.length), 0);
      assert.equal(await h.page.$$eval('.sg-tray .dcard[data-id="t1"] [data-act="approve"]', (e) => e.length), 1, "it can still be answered");
    },
    { reads: { "shell.asks": [{ ...ASKS[0], shared: true }] } },
  ));

const goes = (line: string, body: string) => ({ line, body });
const OPENED = [{ ...ASKS[0], goes: goes("The new agent: Bookkeeper", "Match every bill.\n".repeat(60)) }, ASKS[1], { ...ASKS[0], id: "t3", goes: goes("The new agent: Scout", "Finds customers") }];
t("the words a person opened on a card stay open, where they were read, when the list changes under them", () =>
  withShell(
    async (h) => {
      await h.page.click(".sg-need");
      const fold = '.sg-tray .dcard[data-id="t1"] .x7-goes';
      await h.page.click(`${fold} summary`);
      await h.page.$eval(`${fold} > div`, (e) => { e.scrollTop = 60; });
      await h.page.evaluate(() => { (document.querySelector(".sg-tray") as HTMLElement).dataset["old"] = "1"; });
      await h.page.click('.sg-tray .dcard[data-id="t2"] [data-act="reject"]');
      await h.page.waitForFunction(() => document.querySelectorAll(".sg-tray .dcard").length === 2);
      assert.equal(await h.page.$$eval(".sg-tray[data-old]", (e) => e.length), 0, "the list was drawn again");
      assert.deepEqual(await h.page.$$eval(".sg-tray .x7-goes", (e) => e.map((d) => (d as HTMLDetailsElement).open)), [true, false], "only the opened one is open");
      assert.equal(await h.page.$eval(`${fold} > div`, (e) => e.scrollTop), 60, "still at the line being read");
      await h.page.click('.sg-tray .dcard[data-id="t3"] [data-act="reject"]');
      await h.page.waitForFunction(() => document.querySelectorAll(".sg-tray .dcard").length === 1);
      assert.equal(await h.page.$eval(fold, (e) => (e as HTMLDetailsElement).open), true);
      await h.page.click(`${fold} summary`);
      assert.equal(await h.page.$eval(fold, (e) => (e as HTMLDetailsElement).open), false, "a second press closes it");
    },
    { reads: { "shell.asks": OPENED, "test.push shell.decide.reject": { "shell.asks": [OPENED[0], OPENED[2]] }, "test.push shell.reject": { "shell.asks": [OPENED[0]] } } },
  ));
