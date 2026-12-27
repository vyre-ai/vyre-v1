// "Chats" on Home and the latest chats in search, in a real browser on the sample provider.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import test from "node:test";
import { oldChats } from "./chat-list.ts";
import { acts, t, texts, withShell } from "./tests/panels.ts";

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

const IMPORTED = [{ id: "isc_1", title: "Garden quote", at: Date.UTC(2026, 9, 3) }, { id: "isc_2", title: "Price of paint", at: Date.UTC(2026, 9, 2) }];

t("Chats: moved chats stand in their own Imported group, and pressing one opens it as a chat", () =>
  withShell(async (h) => {
    await open(h);
    assert.deepEqual(await texts(h, ".pal-l h5"), ["Imported"]);
    assert.deepEqual(await texts(h, ".pal-r b"), ["Launch plan", "Sam Ortiz", "Price list", "Garden quote", "Price of paint"]);
    await h.page.keyboard.type("garden");
    assert.deepEqual(await texts(h, ".pal-r b"), ["Garden quote"]);
    await h.page.keyboard.press("Enter");
    await h.page.waitForSelector('.sg-pane[data-key="room.c:th_new"]');
    assert.deepEqual((await acts(h)).filter((a) => a.a === "shell.old_work.continue").map((a) => (a.input as { conversationId: string }).conversationId), ["isc_1"]);
  }, { reads: { "shell.old_chats": IMPORTED } }));

t("Chats: a person with only moved chats is not told there are no chats", () =>
  withShell(async (h) => {
    await open(h);
    assert.equal(await h.page.$$eval(".pal-none", (e) => e.length), 0);
    assert.deepEqual(await texts(h, ".pal-r b"), ["Garden quote", "Price of paint"]);
  }, { reads: { "shell.old_chats": IMPORTED, "shell.chats": [] } }));

t("Chats: when the moved chats cannot be read, the others still list and it says so", () =>
  withShell(async (h) => {
    await open(h);
    assert.deepEqual(await texts(h, ".pal-r b"), ["Launch plan", "Sam Ortiz", "Price list"]);
    assert.deepEqual(await texts(h, ".pal-none"), ["Imported chats could not be read."]);
  }, { fail: ["shell.old_chats"] }));

test("moved chats are listed newest first by the day each shows, not by when they were moved", async () => {
  const rows = await oldChats({ sessions: [{ conversationId: "a", title: "A", startedAt: 1 }, { conversationId: "b", title: "B", startedAt: 3 }] , next: "2" },
    async () => ({ sessions: [{ conversationId: "c", title: "C", startedAt: 2 }] }));
  assert.deepEqual(rows.map((r) => r.id), ["b", "c", "a"]);
});

t("search: a moved chat is found by what was said in it, marked Imported, and opens as a chat", () =>
  withShell(async (h) => {
    await h.page.keyboard.press("Control+k");
    assert.equal(await h.page.$$eval(".pal-l h5", (e) => e.length), 0, "nothing moved is listed before words are typed");
    await h.page.keyboard.type("lease");
    await h.page.waitForFunction(() => document.querySelector(".pal-r:not(.ask) b")?.textContent === "Garden quote");
    assert.deepEqual(await texts(h, ".pal-r:not(.ask) .dim"), ["Imported"], "the server looked in the words, so the name need not hold them");
    await h.page.keyboard.press("Enter");
    await h.page.waitForSelector(`.sg-pane[data-key="room.c:th_new"]`);
    assert.deepEqual((await acts(h)).filter((a) => a.a === "shell.old_work.continue").map((a) => (a.input as { conversationId: string }).conversationId), ["isc_1"]);
  }, { reads: { "shell.search_old": [IMPORTED[0]] } }));

t("search: what is called what was typed comes first, and a long grey line does not push the name out", () =>
  withShell(async (h) => {
    await h.page.keyboard.press("Control+k");
    await h.page.keyboard.type("price");
    await h.page.waitForFunction(() => document.querySelectorAll(".pal-r:not(.ask)").length === 2);
    assert.deepEqual(await texts(h, ".pal-r:not(.ask) b"), ["Price of paint", "Old notes"]);
    assert.ok(await h.page.$$eval(".pal-r:not(.ask)", (rows) => rows.every((r) => (r.querySelector("b") as HTMLElement).offsetWidth > 40 && r.scrollWidth <= r.clientWidth)), "every row keeps its name and stays inside its box");
  }, { reads: { "shell.search": [{ kind: "place", id: "x1", title: "Old notes", sub: "The agent doing it stopped 107 minutes ago without passing the task on. ".repeat(3), icon: "check", open: { kind: "tasks" } }], "shell.search_old": [IMPORTED[1]] } }));

const NOW = Date.UTC(2026, 11, 17, 9);
const TALKS = [
  { id: "ch_mira", title: "Autumn dinner", at: NOW, agents: ["mira"], people: [], before: { title: "Repairing the printer", messageId: "msg_1", at: NOW - 86_400_000 } },
  { id: "ch_price", title: "Price list", at: NOW - 2 * 86_400_000, agents: ["otto"], people: [] },
];
const SHOTS = process.env["VYRE_SHOTS"];
for (const [theme, width] of [["light", 1440], ["dark", 1000]] as const)
  t(`Chats: the talk before this one is a small line under its chat, found by its own name and opened with Return, ${theme} at ${width}`, () =>
    withShell(async (h) => {
      await h.page.keyboard.press("Control+k");
      assert.deepEqual((await texts(h, ".pal-r b")).slice(0, 2), ["Autumn dinner", "Price list"], "the plain search shows chats only");
      await h.page.keyboard.press("Escape");
      await open(h);
      assert.deepEqual(await texts(h, ".pal-r b"), ["Autumn dinner", "Before: Repairing the printer", "Price list"]);
      assert.equal(await h.page.$$eval(".pal-r b", (e) => new Set(e.map((x) => Math.round(x.getBoundingClientRect().left))).size), 1, "the names stand under each other");
      if (SHOTS) {
        mkdirSync(SHOTS, { recursive: true });
        await h.page.screenshot({ path: `${SHOTS}/before-${width}-${theme}.png` });
      }
      await h.page.keyboard.type("printer");
      assert.deepEqual(await texts(h, ".pal-r b"), ["Before: Repairing the printer"]);
      await h.page.keyboard.press("Enter");
      await h.page.waitForSelector('.sg-pane[data-key="room.c:ch_mira"]');
    }, { theme, width, height: 900, reads: { "shell.chats": TALKS } }));
