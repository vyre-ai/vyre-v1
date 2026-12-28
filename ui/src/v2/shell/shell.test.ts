// Behaviour of the shell on the sample provider, in a real browser (the prototype's own click-through checks, ported): the top line, the wall and the composer. Windows are in shell-windows.test.ts.
// Skips with a message when the box has no Chromium.
// @reads /ui/src/v2/shell/tests/harness-entry.ts
// @reads /ui/src/v2/shell/tests/shoot.ts
import assert from "node:assert/strict";
import type { Harness } from "./tests/harness.ts";
import { t, texts, withShell } from "./tests/shell-kit.ts";

/** The spend each card says on its trend word; a card with none is left out. */
const spentOn = (h: Harness, ...ids: string[]) => h.page.$$eval(ids.map((i) => `.x7-wg[data-w="p:${i}"] .x7-c2n i.tr[title]`).join(","), (els) => els.map((e) => (e.getAttribute("title") ?? "").replace(" spent so far", "")));

t("the top line: the Space's name, counts as icon and number, search and the face; no pill, no dot", () =>
  withShell(async (h) => {
    assert.deepEqual(await texts(h, ".sg-space span"), ["Northwind"]);
    assert.deepEqual(await h.page.$$eval(".x7-state .x7-tc", (e) => e.map((x) => [x.getAttribute("aria-label"), x.textContent])), [["21 running", "21"], ["4 need you", "4"], ["7 new messages", "7"]]);
    assert.equal(await h.page.$$eval(".x7-state .x7-tc svg", (e) => e.length), 3, "an icon each");
    for (const b of await h.page.$$(".sg-search, .sg-me, .x7-nav")) {
      assert.ok(await b.getAttribute("aria-label"), "every icon button has a label");
      assert.ok(await b.getAttribute("title"), "and a title");
    }
    assert.equal(await h.page.$$eval(".sg-top .pill, .sg-top .dot, .sg-top .sg-use", (e) => e.length), 0);
    assert.equal(await h.page.$eval(".x7-back", (e) => e.classList.contains("off")), true, "nowhere to go back to on the first screen");
  }));

t("a count of zero is not shown", () =>
  withShell(
    async (h) => {
      assert.deepEqual(await h.page.$$eval(".x7-state .x7-tc", (e) => e.map((x) => x.getAttribute("aria-label"))), ["3 new messages"]);
      assert.equal(await h.page.$$eval(".x7-state .sg-need", (e) => e.length), 0);
    },
    { counts: { running: 0, needs: 0, messages: 3 }, reads: { "shell.asks": [] } },
  ));

t("the wall: one card per project on the Work screen, the ones that need you first, the question in amber", () =>
  withShell(async (h) => {
    assert.deepEqual(await texts(h, ".x7-scrn button.on"), ["Work"]);
    const titles = await texts(h, '.x7-screen[data-s="0"] .x7-pn');
    assert.deepEqual(titles, ["Book 10 demo calls", "December invoices", "Cost per lead under $40 on Meta", "New site live on 6 January", "15% more trial starts from pricing", "Customer replies in under 2 hours"]);
    assert.deepEqual(await texts(h, ".x7-screen .x7-panel.blocked .x7-pask"), ["Send version 3 to 120 clinics?", "Send 12 invoices on Friday 09:00?"]);
    const colour = await h.page.$eval(".x7-panel.blocked .x7-pask", (e) => getComputedStyle(e).color);
    const amber = await h.page.$eval(".v2-shell", (e) => getComputedStyle(e).getPropertyValue("--amber").trim());
    assert.ok(amber.length > 0 && colour !== "", "amber is a token, and the question uses a colour");
  }));

t("real money only: a card shows its total above zero, with 'of' only when a budget is set", () =>
  withShell(
    async (h) => {
      const cost = await spentOn(h, "calls", "ads", "ab");
      assert.deepEqual(cost, ["$212 of $600", "$41 of $150", "$9"]);
      assert.equal((await spentOn(h, "inv")).length, 1);
    },
    {},
  ));

t("a card's money is the spend log's total for its project, one figure; the goal's own figure is only the fallback", () =>
  withShell(
    async (h) => {
      await h.page.waitForFunction(() => document.querySelector('.x7-wg[data-w="p:calls"] .x7-c2n i.tr')?.getAttribute("title") === "$7 of $600 spent so far");
      assert.deepEqual(await spentOn(h, "ads"), ["$3 of $150"]);
      assert.equal((await spentOn(h, "ab")).length, 0, "zero in the log is nothing on the card");
    },
    { patch: { calls: { spent: 212 } }, spend: { calls: 7_000_000, ads: 3_000_000, ab: 0 } },
  ));

t("zero spend shows nothing, and no budget means no 'of'", () =>
  withShell(
    async (h) => {
      assert.equal((await spentOn(h, "ab")).length, 0);
      assert.deepEqual(await spentOn(h, "ads"), ["$41"]);
    },
    { patch: { ab: { spent: 0 }, ads: { budget: 0 } }, spend: { ab: 0 } },
  ));

t("pressing the amber question opens it on the card; Approve takes the action and the count goes down", () =>
  withShell(async (h) => {
    await h.page.click('.x7-panel[data-id="calls"] .x7-pask');
    assert.equal(await h.page.$$eval('.x7-panel[data-id="calls"].asking', (e) => e.length), 1);
    assert.deepEqual(await texts(h, '.x7-panel[data-id="calls"] .x7-b1'), ["Approve"]);
    assert.equal(await h.page.$$eval('.x7-panel[data-id="calls"] .x7-bi[aria-label="Details"]', (e) => e.length), 1);
    await h.page.click('.x7-panel[data-id="calls"] .x7-b1');
    await h.page.waitForFunction(() => document.querySelector(".x7-state .sg-need")?.getAttribute("aria-label") === "3 need you");
    const acts = await h.page.evaluate(() => window.__shell.acts);
    assert.deepEqual(acts.find((a) => a.a === "shell.approve"), { a: "shell.approve", input: { ask: "a-calls-1" } });
    const opened = await h.page.evaluate(() => window.__shell.opened);
    assert.deepEqual(opened, [], "approving does not open the project");
  }));

t("pressing a card opens the project as a window and the wall gives way to it", () =>
  withShell(async (h) => {
    await h.page.click('.x7-panel[data-id="ads"]');
    assert.deepEqual(await texts(h, ".sg-pane .x7-path [aria-current] bdi"), ["Cost per lead under $40 on Meta"]);
    assert.equal(await h.page.$eval(".sg-floor", (e) => (e as HTMLElement).hidden), true);
    assert.equal(await h.page.$eval(".sg", (e) => e.classList.contains("staged")), true);
    assert.equal(await h.page.$$eval(".x7-pn", (e) => e.length), 8, "the wall is still there under it, only hidden");
  }));

t("screens are tabs: Today holds the other projects, the plus offers a new screen", () =>
  withShell(async (h) => {
    await h.page.click('.x7-scrn button[data-s="1"]');
    assert.deepEqual(await texts(h, ".x7-scrn button.on"), ["Today"]);
    assert.deepEqual(await texts(h, ".x7-scrn button[aria-current]"), ["Today"], "the tab just opened is the current one, and Work no longer is");
    assert.deepEqual(await texts(h, '.x7-screen[data-s="1"] .x7-pn'), ["Partnership with Tidewater Group", "Brand refresh"]);
    await h.page.click(".x7-scrn button.add");
    await h.page.click('.x7-addm [data-act="add-screen"]');
    assert.deepEqual(await texts(h, ".x7-scrn button.on"), ["Screen 3"]);
    assert.equal((await h.page.evaluate(() => window.__shell.acts)).some((a) => a.a === "shell.screens.save"), true);
  }));

t("one composer at the bottom: typing a sentence and pressing Return hands it to the app once and clears the field", () =>
  withShell(async (h) => {
    assert.equal(await h.page.$$eval(".sg-comp", (e) => e.length), 1);
    assert.equal(await h.page.$eval(".x7-field", (e) => (e as HTMLInputElement).placeholder), "Ask anyone, or start anything");
    await h.page.fill(".x7-field", "Draft the Friday email");
    await h.page.press(".x7-field", "Enter");
    assert.equal(await h.page.$eval(".x7-field", (e) => (e as HTMLInputElement).value), "");
    await h.page.waitForFunction(() => window.__shell.acts.some((a) => a.a === "shell.home.say"));
    const said = (await h.page.evaluate(() => window.__shell.acts)).filter((a) => a.a === "shell.home.say");
    assert.deepEqual(said.map((a) => (a.input as { text: string }).text), ["Draft the Friday email"]);
    await h.page.press(".x7-field", "Enter");
    assert.equal((await h.page.evaluate(() => window.__shell.acts)).filter((a) => a.a === "shell.home.say").length, 1, "an empty field sends nothing");
  }));

t("words from data are text, never markup", () =>
  withShell(
    async (h) => {
      assert.equal(await h.page.$$eval(".x7-wall img, .x7-wall script", (e) => e.length), 0);
      assert.ok((await texts(h, '.x7-wg[data-w="p:ads"] .x7-pn'))[0]?.includes("<img"));
    },
    { patch: { ads: { title: '<img src=x onerror="document.title=1">', line: "<b>bold</b>" } } },
  ));

t("light and dark both draw, and the theme can change without a remount", () =>
  withShell(
    async (h) => {
      assert.equal(await h.page.$eval(".v2-shell", (e) => (e as HTMLElement).dataset.theme), "light");
      const light = await h.page.$eval(".v2-shell", (e) => getComputedStyle(e).backgroundColor);
      await h.page.evaluate(() => window.__shell.surface.update({ theme: "dark" }));
      const dark = await h.page.$eval(".v2-shell", (e) => getComputedStyle(e).backgroundColor);
      assert.notEqual(light, dark);
    },
    { theme: "light" },
  ));

t("two mounts do not share state", () =>
  withShell(async (h) => {
    await h.page.evaluate(() => {
      const el = document.createElement("div");
      el.id = "second";
      el.style.height = "400px";
      document.body.appendChild(el);
      window.__second = window.vyreShell.start(el, "dark");
    });
    await h.page.waitForSelector("#second .x7-wall");
    await h.page.click('#second .x7-scrn button[data-s="1"]');
    assert.deepEqual(await h.page.$$eval("#app .x7-scrn button.on", (e) => e.map((x) => x.textContent)), ["Work"]);
  }));

const JOINING = { listening: true, asks: [{ id: "app-joining", project: "", text: "An app wants to join", detail: "Type the number it shows you.", action: "Type the number", link: "/oauth/allow" }] };

t("an app asking to join is counted and stands in Need you without its name or number, and its one button opens the Allow page", () =>
  withShell(
    async (h) => {
      await h.page.evaluate(`window.open = (u) => { window.__opened = u; }`);
      await h.page.waitForFunction(() => document.querySelector(".x7-state .sg-need")?.getAttribute("aria-label") === "5 need you");
      await h.page.click(".x7-state .sg-need");
      await h.page.waitForSelector('.dcard[data-id="app-joining"]');
      assert.match((await h.page.textContent('.dcard[data-id="app-joining"]')) ?? "", /An app wants to join.*Type the number it shows you\./);
      assert.equal(await h.page.locator('.dcard[data-id="app-joining"] [data-act="reject"]').count(), 0, "no answer without the number");
      await h.page.click('[data-act="approve"][data-ask="app-joining"]');
      assert.equal(await h.page.evaluate("window.__opened"), "/oauth/allow");
    },
    { reads: { "shell.waiting": JOINING } },
  ));

t("Team opens from its tab, and + offers the Dashboard a company does not have yet", () =>
  withShell(
    async (h) => {
      await h.page.click(".x7-scrn button.add");
      assert.deepEqual(await texts(h, ".x7-addm [role=menuitem]"), ["New project", "New screen", "Dashboard"]);
      await h.page.click(".x7-scrn button.add");
      assert.equal(await h.page.$$eval(".x7-addm", (e) => e.length), 0, "pressing + again puts the menu away");
      await h.page.click(".x7-scrn button.add");
      await h.page.click('.x7-addm [data-act="add-screen"]');
      assert.deepEqual(await texts(h, ".x7-scrn button.on"), ["Screen 3"]);
      await h.page.click('.x7-scrn [data-k="team"]');
      await h.page.waitForSelector('[data-stub="team"]');
    },
    { reads: { "shell.dashboard": { has: false }, "test.older": [] } },
  ));

t("a page that asks to be typed into gets the cursor in the one box", () =>
  withShell(async (h) => {
    await h.page.click('.x7-scrn [data-k="team"]');
    await h.page.waitForSelector('[data-stub="team"]');
    assert.equal(await h.page.evaluate(() => (document.activeElement?.blur?.(), document.activeElement?.className ?? "")), "");
    await h.page.evaluate(() => window.__shell.ctxOf["team"]?.onAction({ type: "type-here" }));
    assert.match(await h.page.evaluate(() => document.activeElement?.className ?? ""), /x7-field/);
  }));

t("New project in the + menu asks for a name and starts it", () =>
  withShell(async (h) => {
    await h.page.click(".x7-scrn button.add");
    await h.page.click('.x7-addm [data-act="add-project"]');
    await h.page.waitForSelector(".x7-newname");
    assert.equal(await h.page.evaluate(() => document.activeElement?.classList.contains("x7-newname")), true, "ready to type the name");
    await h.page.keyboard.type("Intake");
    await h.page.keyboard.press("Enter");
    await h.page.waitForSelector(".sg-pane");
    const made = (await h.page.evaluate(() => window.__shell.acts)).filter((a) => a.a === "shell.project.start");
    assert.deepEqual(made.map((a) => (a.input as { name: string }).name), ["Intake"]);
  }));

t("See tasks opens the Tasks window, also for a person no old page opens for", () =>
  withShell(
    async (h) => {
      await h.page.click('[data-act="see-tasks"]');
      await h.page.waitForSelector('[data-stub="tasks"]');
    },
    { reads: { "test.older": [] } },
  ));

const state = (h: Harness) => h.page.$$eval(".x7-state .x7-msgw", (e) => e.map((x) => x.getAttribute("aria-label")));
const does = (h: Harness, what: string) => h.page.evaluate(`window.__shell.data.act("${what}").then(() => new Promise((r) => setTimeout(r, 30)))`);
const passes = (h: Harness, ms: number) => h.page.evaluate(`(window.__shell.clock.advance(${ms}), new Promise((r) => setTimeout(r, 30)))`);
const MAIL = { "shell.count.messages": { count: 0 }, "test.push test.arrives": { "shell.count.messages": { count: 2 } }, "test.answer test.arrives": {}, "test.after test.seen": { "shell.count.messages": { count: 0 } }, "test.answer test.seen": {} };

t("a message in the chat you are looking at is never counted as new at the top", () =>
  withShell(async (h) => {
    await does(h, "test.arrives");
    assert.deepEqual(await state(h), [], "the chat on screen has not said yet that it was read");
    await does(h, "test.seen");
    await passes(h, 2000);
    assert.deepEqual(await state(h), []);
  }, { reads: { ...MAIL } }));

t("a message in another chat is counted a moment later", () =>
  withShell(async (h) => {
    await does(h, "test.arrives");
    await passes(h, 2000);
    assert.deepEqual(await state(h), ["2 new messages"]);
  }, { reads: { ...MAIL } }));
