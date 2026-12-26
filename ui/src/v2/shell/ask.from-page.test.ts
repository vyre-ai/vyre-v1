// A page with rows picked can hand words to your agent: they go the same way as a sentence typed in the bar. In a real browser.
// @reads /ui/src/v2/shell/tests/harness-entry.ts
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { closeBrowser, haveBrowser, open } from "./tests/harness.ts";

const ok = await haveBrowser();
after(() => closeBrowser());

const askFrom = async (fail: string[]) => {
  const h = await open({ place: "w/data/customers", fail });
  await h.page.waitForSelector('[data-stub="data"]');
  await h.page.evaluate(() => window.__shell.ctxOf["data"]?.askAgent?.("Write to these"));
  return h;
};

test("the words are said to your Assistant, and its chat opens", { skip: ok ? false : "no Chromium on this machine" }, async () => {
  const h = await askFrom([]);
  await h.page.waitForSelector('.sg-pane[data-key="room.c:th_new"]');
  const posts = await h.page.evaluate(() => window.__shell.acts.filter((a) => a.a === "shell.home.say").map((a) => (a.input as { text: string }).text));
  assert.deepEqual(posts, ["Write to these"]);
  assert.deepEqual(h.errors, []);
  await h.close();
});

test("words that did not go come back to the message box, and it says so", { skip: ok ? false : "no Chromium on this machine" }, async () => {
  const h = await askFrom(["shell.home.say"]);
  await h.page.waitForSelector(".x7-askn");
  await h.page.waitForFunction(() => (document.querySelector(".x7-field") as HTMLInputElement).value === "Write to these");
  // the page they were typed on is there again, not an empty screen
  assert.equal(await h.page.locator('.sg-pane[data-key^="data"]').isVisible(), true);
  assert.equal(await h.page.locator('.sg-pane[data-key="room.c:new"]').count(), 0);
  await h.close();
});
