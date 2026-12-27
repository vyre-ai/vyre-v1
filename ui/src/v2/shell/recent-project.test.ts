// The row of a project's main chat, on Home and in search, opens the project: alone, the chat could not say who answers.
// @reads /ui/src/v2/shell/tests/harness-entry.ts
import assert from "node:assert/strict";
import test from "node:test";
import { closeBrowser, haveBrowser, open } from "./tests/harness.ts";
import type { Harness } from "./tests/harness.ts";

const skip = (await haveBrowser()) ? false : "no Chromium on this machine";
test.after(closeBrowser);

const MAIN = { id: "cht_main", title: "marketing", at: 0, agents: [], people: [], projectId: "prj_m", mainOf: "prj_m" };
const room = (h: Harness, id: string) => h.page.waitForFunction((want) => document.querySelector('[data-stub="room"]')?.textContent === "room " + want, id);
const with_ = async (record: unknown, fn: (h: Harness) => Promise<void>): Promise<void> => {
  const h = await open({ reads: { "shell.chats": [MAIN], "shell.people": {}, "shell.record": record } });
  try {
    await fn(h);
    assert.deepEqual(h.errors, []);
  } finally {
    await h.close();
  }
};

test("the row on Home opens the project", { skip }, () => with_({ name: "marketing" }, async (h) => {
  await h.page.click('[data-act="recent-open"]');
  await room(h, "prj_m");
}));

test("the row in search opens the project", { skip }, () => with_({ name: "marketing" }, async (h) => {
  await h.page.click('[data-act="search"]');
  await h.page.click('.pal-r:has-text("marketing")');
  await room(h, "prj_m");
}));

test("someone who may read the chat but not the project still gets the chat", { skip }, () => with_(null, async (h) => {
  await h.page.click('[data-act="recent-open"]');
  await room(h, "c:cht_main");
}));

test("the project already stands open on another chat: the row brings its main chat", { skip }, () => with_({ name: "marketing" }, async (h) => {
  const press = async (n: number) => {
    await h.page.evaluate(() => (document.querySelector('[data-act="recent-open"]') as HTMLElement).click());
    await h.page.waitForFunction((want) => window.__shell.log.filter((l) => l === "update room view=cht_main").length === want, n);
  };
  await h.page.click('[data-act="recent-open"]');
  await room(h, "prj_m");
  await press(1);
  await press(2);
  assert.equal(await h.page.evaluate(() => window.__shell.log.filter((l) => l === "mount room").length), 1);
}));
