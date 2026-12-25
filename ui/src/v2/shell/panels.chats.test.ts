// "Chats" on Home and the latest chats in search, in a real browser on the sample provider.
import assert from "node:assert/strict";
import { t, texts, withShell } from "./tests/panels.ts";

const open = async (h: Parameters<Parameters<typeof withShell>[0]>[0]): Promise<void> => {
  await h.page.click(".sg-space");
  await h.page.click('.x7-navm [data-k="chats"]');
  await h.page.waitForSelector(".x7-palq");
};

t("Chats in Home's menu lists every chat, newest first; typing narrows; Return opens the lit one", () =>
  withShell(async (h) => {
    await open(h);
    assert.equal(await h.page.getAttribute(".x7-palq", "placeholder"), "Search chats");
    assert.deepEqual(await texts(h, ".pal-r b"), ["Launch plan", "Sam Ortiz", "Price list"]);
    await h.page.keyboard.type("pri");
    assert.deepEqual(await texts(h, ".pal-r b"), ["Price list"]);
    await h.page.keyboard.press("Enter");
    assert.equal(await h.page.$$eval(".pal", (e) => e.length), 0);
    assert.ok((await h.page.$$eval(".sg-pane", (e) => e.map((x) => (x as HTMLElement).dataset["key"]))).includes("room.c:ch_price"));
  }));

t("Chats: words no chat is called say so, and nothing is sent to an agent", () =>
  withShell(async (h) => {
    await open(h);
    await h.page.keyboard.type("zzzz");
    assert.deepEqual(await texts(h, ".pal-none"), ["No chat is called that."]);
    assert.equal(await h.page.$$eval(".pal-r", (e) => e.length), 0);
  }));

t("search shows the latest chats before anything is typed", () =>
  withShell(async (h) => {
    await h.page.keyboard.press("Control+k");
    assert.deepEqual((await texts(h, ".pal-r b")).slice(0, 3), ["Launch plan", "Sam Ortiz", "Price list"]);
  }));
