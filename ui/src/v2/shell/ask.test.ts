// The one composer's door: a sentence goes to your main chat with the Assistant and opens it; with no AI account, no Assistant or a failure it says so and keeps the words. In a real browser.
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
const type = async (h: Harness, text: string) => {
  await h.page.fill(".x7-field", text);
  await h.page.press(".x7-field", "Enter");
};

t("a sentence in the bar goes to your main chat with the Assistant, and opens that chat", () =>
  withShell(async (h) => {
    await type(h, "Draft the Friday email");
    await h.page.waitForSelector(".sg-pane");
    const made = (await acts(h)).filter((a) => a.a.startsWith("shell.chat."));
    assert.deepEqual(made.map((a) => a.a), ["shell.chat.main", "shell.chat.post"], "find the chat, then post, in that order");
    assert.equal((made[0]?.input as { agentId: string }).agentId, "mira");
    assert.deepEqual([(made[1]?.input as { threadId: string; text: string }).threadId, (made[1]?.input as { text: string }).text], ["th_new", "Draft the Friday email"]);
    assert.deepEqual(await keys(h), ["room.c:th_new"], "the chat is open");
    assert.deepEqual(await texts(h, ".sg-pane .x7-capnm b"), ["Mira"]);
    assert.equal(await h.page.$eval(".x7-field", (e) => (e as HTMLInputElement).value), "", "the bar is empty");
    assert.equal(await h.page.$$eval(".x7-askn", (e) => e.length), 0);
  }));

t("pressing the Send button sends the sentence too, and the bar holds no button that does nothing", () =>
  withShell(async (h) => {
    assert.deepEqual(await h.page.$$eval(".sg-dockbar .sg-comp button", (e) => e.map((b) => b.getAttribute("aria-label"))), ["Add", "Send"]);
    assert.deepEqual(await h.page.$$eval(".sg-dockbar .x7-go button", (e) => e.filter((b) => !b.textContent?.trim() || !b.getAttribute("data-act")).length), 0, "every recent row above the bar has a name and opens something");
    await h.page.fill(".x7-field", "Draft the Friday email");
    await h.page.click('.sg-dockbar button[aria-label="Send"]');
    await h.page.waitForSelector(".sg-pane");
    assert.deepEqual((await acts(h)).filter((a) => a.a.startsWith("shell.chat.")).map((a) => a.a), ["shell.chat.main", "shell.chat.post"]);
  }));

t("the sentence from the search row 'Ask: ...' does the same", () =>
  withShell(async (h) => {
    await h.page.keyboard.press("Control+k");
    await h.page.keyboard.type("draft the Friday email");
    await h.page.waitForFunction(() => document.querySelectorAll(".pal-r:not(.ask)").length === 0);
    await h.page.keyboard.press("Enter");
    await h.page.waitForSelector(".sg-pane");
    assert.deepEqual(await keys(h), ["room.c:th_new"]);
  }));

t("no AI account: it says so plainly, keeps the words in the bar, sends nothing, and the button opens AI accounts", () =>
  withShell(
    async (h) => {
      await type(h, "Draft the Friday email");
      await h.page.waitForSelector(".x7-askn");
      assert.deepEqual(await texts(h, ".x7-askn span"), ["No AI account is set up, so nobody can answer yet."]);
      assert.equal(await h.page.$eval(".x7-field", (e) => (e as HTMLInputElement).value), "Draft the Friday email");
      assert.equal((await acts(h)).some((a) => a.a.startsWith("shell.chat.")), false, "no chat was started");
      assert.equal(await h.page.$$eval(".sg-pane", (e) => e.length), 0);
      await h.page.click(".x7-askn-b");
      assert.ok((await keys(h)).includes("ai"), "AI accounts opened");
    },
    { reads: { "shell.accounts": { count: 0 } } },
  ));

t("no Assistant in the Space: it says so and keeps the words", () =>
  withShell(
    async (h) => {
      await type(h, "hello");
      await h.page.waitForSelector(".x7-askn");
      assert.deepEqual(await texts(h, ".x7-askn span"), ["You have no agent yet. Make one in Team."]);
      assert.equal(await h.page.$eval(".x7-field", (e) => (e as HTMLInputElement).value), "hello");
      assert.equal(await h.page.$$eval(".x7-askn-b", (e) => e.length), 0, "no button when there is nothing to press");
    },
    { reads: { "shell.assistant": null } },
  ));

t("when the product cannot say how many accounts there are, the shell just tries", () =>
  withShell(
    async (h) => {
      await type(h, "hello");
      await h.page.waitForSelector(".sg-pane");
      assert.deepEqual(await keys(h), ["room.c:th_new"]);
    },
    { reads: { "shell.accounts": null } },
  ));

t("a failure to find the chat shows the server's sentence, keeps the words, and opens nothing; Dismiss puts the notice away", () =>
  withShell(
    async (h) => {
      await type(h, "hello again");
      await h.page.waitForSelector(".x7-askn");
      assert.deepEqual(await texts(h, ".x7-askn span"), ["The server said no."]);
      assert.equal(await h.page.$eval(".x7-field", (e) => (e as HTMLInputElement).value), "hello again");
      assert.equal(await h.page.$$eval(".sg-pane", (e) => e.length), 0);
      await h.page.click('.x7-askn [data-act="askn-x"]');
      assert.equal(await h.page.$$eval(".x7-askn", (e) => e.length), 0);
    },
    { fail: ["shell.chat.main"] },
  ));

/* ---------- "new messages", and how a chat window is named ---------- */
t("'new messages' opens the list of what you have not read, and a row opens that chat", () =>
  withShell(
    async (h) => {
      assert.equal(await h.page.getAttribute(".x7-msgw", "aria-label"), "7 new messages", "the button has a name a person using a screen reader or a script can find");
      await h.page.getByRole("button", { name: "7 new messages" }).click();
      await h.page.waitForSelector(".x7-unread");
      assert.deepEqual(await texts(h, ".x7-unread button"), ["Assistant5", "Launch2", "Pricing"]);
      await h.page.getByRole("menuitem", { name: /Assistant/ }).click();
      await h.page.waitForSelector(".sg-pane");
      assert.deepEqual(await keys(h), ["room.c:th_5"]);
      assert.equal(await h.page.$$eval(".x7-unread", (e) => e.length), 0, "the list is gone");
    },
    { reads: { "shell.unread": [{ threadId: "th_5", title: "Assistant", unread: 5 }, { threadId: "th_6", title: "Launch", unread: 2 }, { threadId: "th_7", title: "Pricing", unread: 0 }] } },
  ));

t("'new messages' with nothing to point at opens Mail", () =>
  withShell(async (h) => {
    await h.page.click(".x7-msgw");
    await h.page.waitForSelector(".sg-pane");
    assert.deepEqual(await keys(h), ["mail"]);
  }));

t("a chat window is named by what the room says it is, and never by the raw id", () =>
  withShell(
    async (h) => {
      await h.page.keyboard.press("Control+k");
      await h.page.keyboard.type("sam");
      await h.page.waitForFunction(() => document.querySelectorAll(".pal-r:not(.ask)").length === 1);
      await h.page.keyboard.press("Enter");
      await h.page.waitForSelector(".sg-pane");
      assert.deepEqual(await texts(h, ".sg-pane .x7-capnm b"), ["Sam Ortiz"], "a search hit brings its own name");
      await h.page.evaluate(() => window.__shell.ctxOf["room"]?.onAction({ type: "thread", id: "thr_9f2", title: "Pricing page review" }));
      assert.deepEqual(await texts(h, ".sg-pane .x7-capnm b"), ["Pricing page review"]);
      assert.equal(await h.page.getAttribute(".sg-pane .x7-cap", "aria-label"), "Pricing page review");
      await h.page.evaluate(() => window.__shell.ctxOf["room"]?.onAction({ type: "thread", id: "thr_9f2" }));
      assert.deepEqual(await texts(h, ".sg-pane .x7-capnm b"), ["Pricing page review"], "a thread message with no title changes nothing");
    },
  ));

t("a chat that has no name yet reads Chat, not its id", () =>
  withShell(async (h) => {
    await h.page.evaluate(() => window.__shell.surface.update({ place: "c/thr_77ab" } as never));
    await h.page.waitForSelector(".sg-pane");
    assert.deepEqual(await texts(h, ".sg-pane .x7-capnm b"), ["Chat"]);
    assert.ok(!(await h.page.$eval(".sg-pane .x7-capslot", (e) => e.outerHTML)).includes("thr_77ab"), "the id is in neither the name nor its labels");
  }));

t("a failure to post leaves no half-opened window and keeps the words", () =>
  withShell(
    async (h) => {
      await type(h, "one more");
      await h.page.waitForSelector(".x7-askn");
      assert.equal(await h.page.$$eval(".sg-pane", (e) => e.length), 0, "the chat opens only after the post went through");
      assert.equal(await h.page.$eval(".x7-field", (e) => (e as HTMLInputElement).value), "one more");
    },
    { fail: ["shell.chat.post"] },
  ));
