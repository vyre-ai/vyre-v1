// Enter opens the chat at once, with the words in it, before the server has said anything: a first message, and the next one. In a real browser.
// @reads /ui/src/v2/shell/tests/harness-entry.ts
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { closeBrowser, haveBrowser, open } from "./tests/harness.ts";
import type { Harness } from "./tests/harness.ts";

const ok = await haveBrowser();
after(() => closeBrowser());
const t = (name: string, fn: () => Promise<void>) => test(name, { skip: ok ? false : "no Chromium on this machine" }, fn);

async function withShell(fn: (h: Harness) => Promise<void>): Promise<void> {
  const h = await open();
  try {
    await fn(h);
    assert.deepEqual(h.errors, [], "no page errors");
  } finally {
    await h.close();
  }
}
const acts = (h: Harness) => h.page.evaluate(() => window.__shell.acts);
const keys = (h: Harness) => h.page.$$eval(".sg-pane", (e) => e.map((x) => (x as HTMLElement).dataset["key"]));
const type = async (h: Harness, text: string) => {
  await h.page.fill(".x7-field", text);
  await h.page.press(".x7-field", "Enter");
};

/* The key press and what is on screen after it, in one go: nothing the server says can have arrived in between. */
const enterNow = (h: Harness, text: string) =>
  h.page.evaluate((words) => {
    const field = document.querySelector<HTMLInputElement>(".x7-field")!;
    field.value = words;
    field.focus();
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    return {
      panes: [...document.querySelectorAll<HTMLElement>(".sg-pane")].map((x) => x.dataset["key"]),
      posted: window.__shell.acts.filter((a) => a.a === "shell.home.say").length,
    };
  }, text);

t("Enter opens the chat at once, before the server has answered anything", () =>
  withShell(async (h) => {
    await h.page.waitForLoadState("networkidle");
    assert.deepEqual(await enterNow(h, "test"), { panes: ["room.c:new"], posted: 1 }, "nothing was asked first: the words left with the press");
    await h.page.waitForFunction(() => document.querySelector<HTMLElement>(".sg-pane")?.dataset["key"] === "room.c:th_new");
    assert.deepEqual(await keys(h), ["room.c:th_new"], "the chat's own window takes the first one's place");
  }));

t("the next time, Enter opens your own chat with the Assistant at once", () =>
  withShell(async (h) => {
    await type(h, "first");
    await h.page.waitForFunction(() => window.__shell.acts.some((a) => a.a === "shell.home.say"));
    const shut = await h.page.$('.sg-pane [data-act="shut"], .sg-pane .x7-x');
    if (shut && (await shut.isVisible())) await shut.click();
    const after = await enterNow(h, "second");
    assert.ok(after.panes.includes("room.c:th_new"), "the same chat, at once: " + after.panes.join());
    assert.equal(after.posted, 2, "and the words are already on their way");
    assert.equal((await acts(h)).filter((a) => a.a.startsWith("shell.chat.")).length, 0, "both went as new questions, not as chat messages");
  }));

t("after a first message, Back leads to where you were, not to the empty chat", () =>
  withShell(async (h) => {
    await h.page.waitForLoadState("networkidle");
    await enterNow(h, "test");
    await h.page.waitForFunction(() => document.querySelector<HTMLElement>(".sg-pane")?.dataset["key"] === "room.c:th_new");
    await h.page.evaluate(() => {
      const b = document.querySelector<HTMLElement>("[data-act=back]");
      if (!b) throw new Error("no back button");
      b.click();
    });
    await h.page.waitForFunction(() => !document.querySelector('[data-key="room.c:new"]'));
    const got = await keys(h);
    assert.ok(!got.includes("room.c:new"), "Back shows: " + got.join());
  }));
