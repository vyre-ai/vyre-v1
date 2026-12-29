// What an agent opens by itself takes an empty place or waits as a tab, never takes over what is read, and is called open only when it is there.
// @reads /ui/src/v2/shell/tests/harness-entry.ts
// @reads /ui/src/v2/shell/shell.css
import assert from "node:assert/strict";
import type { Harness } from "./tests/harness.ts";
import { t, texts, withShell } from "./tests/shell-kit.ts";

const open = (h: Harness, target: Record<string, string>, agent = true) =>
  h.page.evaluate(async ([x, a]) => (await window.__shell.ctxOf["room"]?.onOpen(x as never, { agent: a as boolean })) ?? null, [target, agent] as const);
const panes = (h: Harness) => h.page.$$eval(".sg-pane", (e) => e.length);
const chat = { kind: "chat", id: "t9", title: "Fixing the printer" };
const inChat = (fn: (h: Harness) => Promise<void>) =>
  withShell(async (h) => { await h.page.click('.x7-panel[data-id="calls"] .x7-pn'); await open(h, chat, false); await fn(h); }, { reads: { "shell.chats": [] }, width: 1280 });

t("with only the chat up, it takes the place beside it; the next one waits as a tab marked new", () =>
  inChat(async (h) => {
    assert.equal(await panes(h), 1);
    assert.equal(await open(h, { kind: "library" }), true);
    assert.equal(await panes(h), 2);
    assert.equal(await open(h, { kind: "mail" }), true);
    assert.equal(await panes(h), 2);
    assert.deepEqual(await texts(h, ".sg-pane:nth-of-type(2) .x7-tab .x7-nm"), ["Library", "Mail"]);
    assert.deepEqual(await texts(h, ".x7-tab.on .x7-nm"), ["Library"], "what is being read stays in front");
    assert.match((await texts(h, '.x7-tab[data-tab="mail"]')).join(), /new/i);
  }));

t("another chat does not replace the one being read, and is not called open", () =>
  inChat(async (h) => {
    assert.equal(await open(h, { kind: "chat", id: "t10", title: "Other" }), false);
    assert.match(await h.page.textContent(".sg-pane") ?? "", /Fixing the printer/);
  }));

t("a thing with no screen is not called open", () =>
  inChat(async (h) => {
    assert.equal(await open(h, { kind: "page", id: "art_1" }), false);
    assert.equal(await panes(h), 1);
  }));

t("in a small window it waits behind the chat, which stays in front", () =>
  withShell(async (h) => {
    await h.page.click('.x7-panel[data-id="calls"] .x7-pn');
    assert.equal(await open(h, { kind: "library" }), true);
    assert.equal(await h.page.isVisible('.sg-pane.x7-resside'), false);
    assert.equal(await h.page.isVisible('[data-stub="room"]'), true);
    /* the chat's side button brings it in front */
    await h.page.evaluate(() => window.__shell.ctxOf["room"]?.side?.toggle());
    assert.equal(await h.page.isVisible('.sg-pane.x7-resside'), true);
  }, { width: 420 }));
