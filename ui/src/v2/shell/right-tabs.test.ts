// The right side as tabs: more than one thing beside a chat stands as tabs, Activity among them, and a small window shows one side at a time.
// Skips with a message when the box has no Chromium.
// @reads /ui/src/v2/shell/tests/harness-entry.ts
import assert from "node:assert/strict";
import type { Harness } from "./tests/harness.ts";
import { t, texts, withShell } from "./tests/shell-kit.ts";

const openCalls = (h: Harness) => h.page.click('.x7-panel[data-id="calls"] .x7-pn');
const open = (h: Harness, ...kinds: string[]) =>
  h.page.evaluate((list) => list.forEach((kind) => window.__shell.ctxOf["room"]?.onOpen({ kind })), kinds);
const names = (h: Harness) => texts(h, ".sg-pane:nth-of-type(2) .x7-tab:not([hidden]) .x7-nm");
const front = (h: Harness) => texts(h, ".x7-tab.on .x7-nm");
const side = (h: Harness, what: "toggle" | "open" | "shut") =>
  h.page.evaluate((w) => {
    const s = window.__shell.ctxOf["room"]!.side!;
    if (w === "toggle") s.toggle();
    else s.ask(w === "open");
  }, what);
const told = (h: Harness) => h.page.evaluate(() => [window.__shell.ctxOf["room"]!.side!.shown, window.__shell.ctxOf["room"]!.side!.tabs]);
const windows = (h: Harness) => h.page.$$eval(".sg-pane", (e) => e.length);

t("a second thing beside the chat is a tab: one right window, the tabs press and close, and one left is a plain window again", () =>
  withShell(async (h) => {
    await openCalls(h);
    await open(h, "mail");
    assert.deepEqual(await names(h), [], "one thing: no tabs");
    await open(h, "team");
    assert.equal(await windows(h), 2);
    assert.deepEqual(await names(h), ["Mail", "Team"]);
    assert.deepEqual(await front(h), ["Team"]);
    await h.page.click('.x7-tab [data-act="tab"][data-key="mail"]');
    assert.deepEqual(await front(h), ["Mail"]);
    assert.equal(await h.page.$$eval(".sg-pane:nth-of-type(2) [data-stub=mail]", (e) => e.length), 1);
    await h.page.click('[data-act="tab-x"][data-key="mail"]');
    assert.deepEqual(await names(h), []);
    assert.deepEqual(await texts(h, ".sg-pane:nth-of-type(2) .sg-pt b"), ["Team"]);
    assert.equal(await h.page.$$eval(".sg-pane:nth-of-type(2) .sg-ph [aria-label=Close]", (e) => e.length), 1);
  }));

t("Activity is a tab of the right side: the chat is told where its panel stands, and the panel button hides and shows the side", () =>
  withShell(async (h) => {
    await openCalls(h);
    assert.deepEqual(await told(h), [false, 0]);
    await side(h, "toggle");
    assert.deepEqual(await told(h), [true, 1], "nothing was open: Activity comes");
    assert.equal(await h.page.$$eval(".sg-pane[data-kind=activity] .x7-acthost", (e) => e.length), 1);
    await open(h, "mail");
    assert.deepEqual(await names(h), ["Activity", "Mail"]);
    assert.deepEqual(await told(h), [false, 2]);
    await side(h, "toggle");
    assert.equal(await windows(h), 1, "the side is hidden");
    await side(h, "toggle");
    assert.deepEqual(await front(h), ["Mail"], "and comes back on the tab it had");
    await side(h, "open");
    assert.deepEqual(await front(h), ["Activity"]);
    await side(h, "shut");
    assert.equal(await windows(h), 1);
    assert.deepEqual(await told(h), [false, 2], "its tabs stay");
  }));

t("tabs that do not fit stand under N more, and one picked there comes to the front", () =>
  withShell(async (h) => {
    await openCalls(h);
    await open(h, "mail", "team", "data", "tasks", "files", "library", "calendar");
    /* measured again as the window reaches its width, so wait for the count and the line to agree */
    await h.page.waitForFunction(() => document.querySelector(".x7-tabmore")?.textContent === `${document.querySelectorAll(".x7-tab[hidden]").length} more`);
    const shown = (await names(h)).length;
    assert.ok(shown >= 1 && shown < 7, "some are put away, got " + shown);
    assert.equal(await h.page.$$eval(".x7-tabmenu [data-act=tab]", (e) => e.length), 7 - shown);
    assert.equal(await h.page.$eval(".x7-tabmenu", (e) => (e as HTMLElement).hidden), true);
    await h.page.click(".x7-tabmore");
    const first = await h.page.$eval(".x7-tabmenu [data-act=tab]", (e) => (e as HTMLElement).dataset["key"]!);
    await h.page.click(`.x7-tabmenu [data-key="${first}"]`);
    assert.equal(await h.page.$eval(".x7-tab.on [data-act=tab]", (e) => (e as HTMLElement).dataset["key"]), first);
    assert.equal(await h.page.$eval(".x7-tab.on", (e) => (e as HTMLElement).hidden), false);
  }, { width: 1100 }));

t("a small window shows one side at a time, and minimise on the right goes back to the chat", () =>
  withShell(async (h) => {
    await openCalls(h);
    await open(h, "mail");
    const seen = () => h.page.$$eval(".sg-pane", (e) => e.filter((x) => x.getBoundingClientRect().width > 0).map((x) => (x as HTMLElement).dataset["key"]));
    assert.deepEqual(await seen(), ["mail"]);
    await h.page.click('.sg-pane[data-key="mail"] [aria-label=Minimise]');
    assert.deepEqual(await seen(), ["room.calls"]);
  }, { width: 700 }));

const line = (h: Harness) =>
  h.page.evaluate(() => {
    const el = document.querySelector<HTMLElement>(".x7-glide")!;
    const name = document.querySelector(".x7-tab.on [data-act=tab]")!.getBoundingClientRect();
    const moving = el.getAnimations().length > 0;
    el.getAnimations().forEach((a) => a.finish());
    const at = el.getBoundingClientRect();
    return { moving, lines: document.querySelectorAll(".x7-glide").length, off: Math.round(at.left - name.left), short: Math.round(name.width - at.width) };
  });

t("one line stands under the tab in front, and slides to the tab that is pressed", () =>
  withShell(async (h) => {
    await openCalls(h);
    await open(h, "mail", "team");
    await h.page.click('.x7-tab [data-act="tab"][data-key="mail"]');
    assert.deepEqual(await line(h), { moving: true, lines: 1, off: 10, short: 36 });
  }));

t("with reduced motion the line under the tabs just moves", () =>
  withShell(async (h) => {
    await h.page.emulateMedia({ reducedMotion: "reduce" });
    await openCalls(h);
    await open(h, "mail", "team");
    await h.page.click('.x7-tab [data-act="tab"][data-key="mail"]');
    assert.deepEqual(await line(h), { moving: false, lines: 1, off: 10, short: 36 });
  }));

t("small window: the chat's side button says new while a tab an agent added has not been looked at", () =>
  withShell(async (h) => {
    const fresh = () => h.page.evaluate(() => !!window.__shell.ctxOf["room"]!.side!.fresh);
    await openCalls(h);
    assert.equal(await fresh(), false);
    await h.page.evaluate(() => window.__shell.ctxOf["room"]!.onOpen({ kind: "mail" }, { agent: true }));
    assert.equal(await fresh(), true, "it waits behind the chat");
    await side(h, "toggle");
    assert.equal(await fresh(), false, "looked at");
    await h.page.click('.sg-pane[data-key="mail"] [aria-label=Minimise]');
    assert.equal(await fresh(), false, "and it stays looked at");
  }, { width: 700 }));

t("the Activity tab draws no second close cross or title over the panel inside it", () =>
  withShell(async (h) => {
    await openCalls(h);
    await side(h, "toggle");
    const seen = await h.page.evaluate(() => {
      const host = document.querySelector(".x7-acthost")!;
      host.innerHTML = '<aside class="wk-panel wr-side"><header class="wk-head"><b>Work in this chat</b><button data-act="work-close">x</button></header></aside><aside class="wk-panel wr-side"><header class="wk-head wr-head"><h2>Cy is checking</h2><button data-act="work-close">x</button></header></aside>';
      return Array.from(host.querySelectorAll("header, h2, button"), (e) => (e as HTMLElement).checkVisibility());
    });
    assert.deepEqual(seen, [false, false, true, true, false]);
  }));

t("a file an agent opens is named on its tab before anyone looks at it", () =>
  withShell(async (h) => {
    await openCalls(h);
    await open(h, "mail");
    await h.page.evaluate(() => window.__shell.ctxOf["room"]!.onOpen({ kind: "file", id: "checkprices", title: "Price list.md" }, { agent: true }));
    assert.deepEqual(await names(h), ["Mail", "Price list.md"]);
  }));
