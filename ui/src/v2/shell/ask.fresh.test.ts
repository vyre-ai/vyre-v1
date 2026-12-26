// Words typed on Home start a talk of their own: they go to your Assistant in one press (never as a plain chat message), with files too. In a real browser.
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
const sent = async (h: Harness) => (await h.page.evaluate(() => window.__shell.acts)).filter((a) => a.a.startsWith("shell.chat.") || a.a.startsWith("shell.home."));
const keys = (h: Harness) => h.page.$$eval(".sg-pane", (e) => e.map((x) => (x as HTMLElement).dataset["key"]));
const bar = (h: Harness) => h.page.$eval(".x7-field", (e) => (e as HTMLInputElement).value);
const notes = (h: Harness) => h.page.$$eval(".x7-askn span", (e) => e.map((x) => x.textContent));
const type = async (h: Harness, text: string) => {
  await h.page.fill(".x7-field", text);
  await h.page.press(".x7-field", "Enter");
};
const refusal = (reason: string) => ({ reads: { "test.answer shell.home.say": { sent: false, reason, agentId: "", name: "", threadId: "" } } });

t("Enter on Home says it to your Assistant as a new question, and opens the chat it answers in", () =>
  withShell(async (h) => {
    await type(h, "What is left for Friday?");
    await h.page.waitForSelector(".sg-pane");
    await h.page.waitForFunction(() => window.__shell.acts.some((a) => a.a === "shell.home.say"));
    const made = await sent(h);
    assert.deepEqual(made.map((a) => a.a), ["shell.home.say"]);
    const i = made[0]?.input as { text: string; key: string };
    assert.equal(i.text, "What is left for Friday?");
    assert.ok(i.key, "it has a key, so it is said once however often it arrives");
    assert.deepEqual(await keys(h), ["room.c:th_new"]);
    assert.equal(await bar(h), "");
  }));

t("when nobody can answer, it says why and the words stay in the bar", () =>
  withShell(async (h) => {
    await type(h, "hello");
    await h.page.waitForSelector(".x7-askn");
    assert.deepEqual(await notes(h), ["No AI account is set up, so nobody can answer yet."]);
    assert.equal(await h.page.$$eval(".x7-askn-b", (e) => e.length), 1, "with the button that sets one up");
    assert.equal(await bar(h), "hello");
    assert.equal(await h.page.$$eval(".sg-pane", (e) => e.length), 0);
  }, refusal("no_account")));

t("with no agent to answer, it says that", () =>
  withShell(async (h) => {
    await type(h, "hello");
    await h.page.waitForSelector(".x7-askn");
    assert.deepEqual(await notes(h), ["You have no agent yet. Make one in Team."]);
    assert.equal(await bar(h), "hello");
  }, refusal("no_assistant")));

t("files typed with words go the same way, and leave the bar only once they are sent", () =>
  withShell(async (h) => {
    await h.page.evaluate(() => {
      const data = new DataTransfer();
      data.items.add(new File(["x"], "plan.txt", { type: "text/plain" }));
      document.querySelector(".v2-shell")?.dispatchEvent(new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true }));
    });
    await h.page.waitForSelector(".x7-tray");
    await type(h, "read this");
    await h.page.waitForSelector(".sg-pane");
    const made = await sent(h);
    assert.deepEqual(made.map((a) => a.a), ["shell.home.say"]);
    assert.equal((made[0]?.input as { files: unknown[] }).files.length, 1);
    assert.deepEqual(await keys(h), ["room.c:th_new"]);
  }));
