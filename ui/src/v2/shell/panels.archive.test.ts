// Archive on a chat's row, Undo, and the "Archived" line at the foot of "Chats", in a real browser on the sample provider.
import assert from "node:assert/strict";
import { acts, t, texts, withShell } from "./tests/panels.ts";
import type { Harness } from "./tests/harness.ts";

const open = async (h: Harness): Promise<void> => {
  await h.page.click(".sg-space");
  await h.page.click('.x7-navm [data-k="chats"]');
  await h.page.waitForSelector(".x7-palq");
};
const rows = (h: Harness) => texts(h, ".pal-r b");
const line = (h: Harness) => texts(h, ".pal-put");
const did = async (h: Harness, name: string, id: string): Promise<boolean> => JSON.stringify(await acts(h)).includes(JSON.stringify([name, { threadId: id }]).slice(1, -1)) || (await acts(h)).some((a) => JSON.stringify(a).includes(name) && JSON.stringify(a).includes(id));
const LIVE = ["Launch plan", "Sam Ortiz", "Price list"];
const PUT = ["Stand for the autumn fair", "Office lease questions"];

t("an archived chat is not in the list, and typing does not find it while the Archived part is closed", () =>
  withShell(async (h) => {
    await open(h);
    assert.deepEqual(await rows(h), LIVE);
    assert.deepEqual(await line(h), ["Archived, 2"]);
    await h.page.keyboard.type("fair");
    assert.deepEqual(await rows(h), []);
    assert.deepEqual(await texts(h, ".pal-none"), ["No chat is called that."]);
  }));

t("the Archived line opens and closes; typing then finds what it holds; Bring back calls unarchive", () =>
  withShell(async (h) => {
    await open(h);
    await h.page.click(".pal-put");
    assert.deepEqual(await rows(h), [...LIVE, ...PUT]);
    assert.equal(await h.page.getAttribute(".pal-put", "aria-expanded"), "true");
    await h.page.click(".pal-put");
    assert.deepEqual(await rows(h), LIVE);
    await h.page.click(".pal-put");
    await h.page.keyboard.type("fair");
    assert.deepEqual(await rows(h), [PUT[0]]);
    await h.page.click('.pal-back[data-id="ch_fair"]');
    await h.page.waitForSelector('.pal-x[data-id="ch_fair"]', { state: "attached" });
    assert.ok(await did(h, "chatmenu.unarchive", "ch_fair"));
    assert.deepEqual(await line(h), ["Archived, 1"]);
  }));

t("Archive on the row takes the row out and offers Undo, which brings it back", () =>
  withShell(async (h) => {
    await open(h);
    await h.page.hover('.pal-w:has([data-id="ch_price"])');
    const b = '.pal-x[data-id="ch_price"]';
    assert.equal(await h.page.getAttribute(b, "aria-label"), "Archive");
    assert.equal(await h.page.getAttribute(b, "title"), "Archive");
    await h.page.click(b);
    await h.page.waitForSelector(".x7-askn");
    assert.ok(await did(h, "chatmenu.archive", "ch_price"));
    assert.deepEqual(await rows(h), ["Launch plan", "Sam Ortiz"]);
    assert.deepEqual(await line(h), ["Archived, 3"]);
    await h.page.click('.x7-askn [data-act="chat-unarchive"]');
    await h.page.waitForSelector(b, { state: "attached" });
    assert.ok(await did(h, "chatmenu.unarchive", "ch_price"));
    assert.deepEqual(await rows(h), LIVE);
    assert.equal(await h.page.$$eval(".x7-askn", (e) => e.length), 0);
  }));

t("by keyboard: Tab reaches Archive, arrows reach the Archived line and Return opens it", () =>
  withShell(async (h) => {
    await open(h);
    for (let i = 0; i < 3; i++) await h.page.keyboard.press("ArrowDown");
    assert.equal(await h.page.$$eval(".pal-put.on", (e) => e.length), 1);
    await h.page.keyboard.press("Enter");
    await h.page.waitForSelector(".pal-back");
    assert.equal(await h.page.$$eval(".pal", (e) => e.length), 1);
    await h.page.focus(".x7-palq");
    await h.page.keyboard.press("Tab");
    await h.page.keyboard.press("Tab");
    assert.equal(await h.page.evaluate(() => document.activeElement?.getAttribute("aria-label")), "Archive");
    assert.equal(await h.page.evaluate(() => getComputedStyle(document.activeElement!).opacity), "1");
    await h.page.keyboard.press("Enter");
    await h.page.waitForSelector(".x7-askn");
    assert.deepEqual((await rows(h)).slice(0, 2), ["Sam Ortiz", "Price list"]);
    assert.equal(await h.page.evaluate(() => (document.activeElement as HTMLElement).dataset["id"]), "ch_sam");
  }));

t("Home's latest chats have Archive on the row too, and leave the archived ones out", () =>
  withShell(async (h) => {
    await h.page.waitForSelector(".x7-go .x7-rx", { state: "attached" });
    assert.deepEqual(await texts(h, ".x7-go b"), LIVE);
    await h.page.hover('.x7-rw:has([data-id="ch_sam"])');
    await h.page.click('.x7-rx[data-id="ch_sam"]');
    await h.page.waitForSelector(".x7-askn");
    assert.deepEqual(await texts(h, ".x7-go b"), ["Launch plan", "Price list"]);
    await h.page.click('.x7-askn [data-act="chat-unarchive"]');
    await h.page.waitForSelector('.x7-rx[data-id="ch_sam"]', { state: "attached" });
    assert.deepEqual(await texts(h, ".x7-go b"), LIVE);
  }));

t("a refusal puts the row back and says why, with no Undo", () =>
  withShell(async (h) => {
    await open(h);
    await h.page.hover('.pal-w:has([data-id="ch_price"])');
    await h.page.click('.pal-x[data-id="ch_price"]');
    await h.page.waitForSelector(".x7-askn");
    assert.deepEqual(await rows(h), LIVE);
    assert.equal(await h.page.$$eval('.x7-askn [data-act="chat-unarchive"]', (e) => e.length), 0);
  }, { fail: ["chatmenu.archive"] }));
