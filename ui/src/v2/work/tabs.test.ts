// The browser's own tabs in the strip, end to end in headless Chromium: the surface on live.ts's capabilities, a fake Space, and a real WebSocket in the place of the agent's browser.
import test from "node:test";
import assert from "node:assert/strict";
import type { Browser, Page } from "playwright-core";
import { chromePath } from "./tests/chrome.ts";
import { buildPage } from "./tests/page.ts";
import { startWsServer } from "./tests/ws-server.ts";
import type { Conn, WsServer } from "./tests/ws-server.ts";

const ms = (n: number): Promise<void> => new Promise((r) => setTimeout(r, n));
async function until(f: () => boolean | Promise<boolean>, what: string, limit = 4000): Promise<void> {
  for (let i = 0; i < limit / 25; i++) {
    if (await f()) return;
    await ms(25);
  }
  assert.fail(`timed out waiting for ${what}`);
}

let browser: Browser;
let page: Page;
let ws: WsServer;
let holder: string | undefined;
let refuseTake = false;
let takeAfter = 0;
let takes = 0;
/** How often the page asked for a line: each gets a ticket with its number. */
let streams = 0;
let warms = 0;
let refuseWarm = false;
let noBrowser = false;
let asleep = false;
let terminal = false;
const errors: string[] = [];

test.before(async () => {
  ws = await startWsServer(await buildPage());
  const { chromium } = await import("playwright-core");
  browser = await chromium.launch({ executablePath: chromePath(chromium.executablePath()), args: ["--no-sandbox"] });
  page = await (await browser.newContext({ viewport: { width: 1000, height: 700 } })).newPage();
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.exposeFunction("__call", async (cap: string) => {
    switch (cap) {
      case "computers.browser.profiles":
        return { profiles: noBrowser ? [] : [{ agentId: "agt_sage", running: !asleep, tabs: 2, busy: false, viewers: 1, state: asleep ? "asleep" : "running", access: "owner", ...(holder ? { takeoverBy: holder } : {}) }], maxRunning: 4 };
      case "agents.get":
        return { agent: { agentId: "agt_sage", name: "Sage" } };
      case "terminal.list":
        return { terminals: terminal ? [{ terminalId: "trm_1", name: "check list", host: "agent_computer", agentId: "agt_sage", state: "running", exitCode: null }] : [] };
      case "terminal.read":
        return { text: "ready" };
      case "computers.browser.stream":
        return { url: "/mjpeg", ws: `ws://127.0.0.1:${ws.port}/s?t=${++streams}`, width: 1280, height: 800, expiresAt: 1 };
      case "computers.browser.warm":
        warms++;
        if (refuseWarm) throw new Error("no room");
        return { state: "warming" };
      case "computers.browser.take_over":
        takes++;
        await ms(takeAfter);
        if (refuseTake) throw new Error("held by someone else");
        holder = "usr_me";
        return { profile: {} };
      default:
        throw new Error("no " + cap);
    }
  });
  page.setDefaultTimeout(5000);
  await page.goto(`http://127.0.0.1:${ws.port}/`);
});
test.beforeEach(async () => {
  holder = undefined;
  refuseTake = refuseWarm = noBrowser = asleep = terminal = false;
  takeAfter = takes = warms = 0;
  await page.setViewportSize({ width: 1000, height: 700 });
});
test.after(async () => {
  await browser?.close();
  ws?.close();
});

interface Told {
  id: string;
  title: string;
  front?: boolean;
}
const A = { id: "a", title: "Inbox" };
const B = { id: "b", title: "Invoices" };
const C = { id: "c", title: "" };
/** What the browser says: the front one first, as the real one does. */
const tell = (c: Conn, ...tabs: Told[]): void => c.sendText(JSON.stringify({ t: "tabs", tabs: tabs.map((t, i) => ({ front: i === 0, ...t })) }));
const answer = (c: Conn, m: Record<string, unknown>): void => c.sendText(JSON.stringify(m));
const moves = (c: Conn): Array<Record<string, unknown>> => c.messages.filter((m) => m["t"] === "tab").map(({ seq: _seq, ...m }) => m);
const seqOf = (c: Conn): unknown => c.messages.filter((m) => m["t"] === "tab").at(-1)!["seq"];
const names = (): Promise<string[]> => page.locator(".w-tab .w-tt").allTextContents();
const front = (): Promise<string[]> => page.locator(".w-tab.on .w-tt").allTextContents();
const caption = async (): Promise<string> => (await page.locator(".w-cap").allTextContents()).join();
const tab = (name: string) => page.locator(".w-tab", { hasText: name });
const shows = (list: string[]): Promise<void> => until(async () => JSON.stringify(await names()) === JSON.stringify(list), `the strip ${list.join(", ")}`);
const inFront = (name: string): Promise<void> => until(async () => JSON.stringify(await front()) === JSON.stringify([name]), `${name} in front`);
const last = (): Conn => ws.conns.at(-1)!;

async function mount(): Promise<void> {
  await page.evaluate(() => window.__bootLive({ id: "agt_sage", me: "usr_me" }));
}
async function open(held: boolean): Promise<Conn> {
  if (held) holder = "usr_me";
  const n = ws.conns.length;
  await mount();
  await until(() => ws.conns.length > n, "the socket");
  // the page may open a line that only watches before it knows who holds the controls, and closes it again: the one that stays has the last ticket asked for
  if (held) await page.waitForSelector("[data-a=whand][aria-pressed=true]");
  await until(() => ws.conns.at(-1)!.ticket === String(streams), "the line that stays");
  return last();
}

test("the strip shows the tabs that are really open, as plain text; until they are known it is one tab without a close button", async () => {
  const c = await open(false);
  assert.deepEqual(await names(), ["Browser, 2 tabs"]);
  assert.equal(await page.locator(".w-tab .w-x").count(), 0);
  tell(c, { id: "a", title: "<b>Inbox</b>" }, B, C);
  await shows(["<b>Inbox</b>", "Invoices", "New tab"]);
  assert.deepEqual(await front(), ["<b>Inbox</b>"]);
  assert.equal(await page.locator(".w-tab b").count(), 0);
  assert.equal(await page.locator(".w-tab .w-x").count(), 3);
});

test("a tab keeps its place when another comes in front, and a new one comes last", async () => {
  const c = await open(false);
  tell(c, A, B, C);
  await shows(["Inbox", "Invoices", "New tab"]);
  tell(c, C, A, B);
  await inFront("New tab");
  assert.deepEqual(await names(), ["Inbox", "Invoices", "New tab"]);
  tell(c, { id: "d", title: "News" }, C, B);
  await shows(["Invoices", "New tab", "News"]);
  assert.deepEqual(await front(), ["News"]);
});

test("with the controls: a press shows the tab at once, and asks the browser for it once", async () => {
  const c = await open(true);
  tell(c, A, B);
  await shows(["Inbox", "Invoices"]);
  await tab("Invoices").click();
  await inFront("Invoices");
  await until(() => moves(c).length > 0, "the move");
  tell(c, B, A);
  answer(c, { t: "ack", seq: seqOf(c) });
  await ms(100);
  assert.deepEqual(await front(), ["Invoices"]);
  await tab("Invoices").click();
  await ms(100);
  assert.deepEqual(moves(c), [{ t: "tab", do: "use", id: "b" }], "a press on the tab in front asks for nothing");
  assert.equal(takes, 0);
});

test("a tab that is gone: the browser's words are shown, and the tab that was in front is in front again", async () => {
  const c = await open(true);
  tell(c, A, B);
  await shows(["Inbox", "Invoices"]);
  await tab("Invoices").click();
  await until(() => moves(c).length === 1, "the move");
  answer(c, { t: "refused", seq: seqOf(c), reason: "That tab is not open any more." });
  await until(async () => /That tab is not open any more\./.test(await caption()), "the words");
  await inFront("Inbox");
});

test("New tab and the close button work on the real browser", async () => {
  const c = await open(true);
  tell(c, A, B);
  await shows(["Inbox", "Invoices"]);
  await page.click("[data-a=wplus]");
  assert.deepEqual(await page.locator(".w-menu .w-mi").allTextContents(), ["New tab", "New terminal"]);
  await page.click("[data-a=wnew]");
  assert.equal(await page.locator(".w-menu").count(), 0);
  await tab("Invoices").hover();
  await tab("Invoices").locator(".w-x").click();
  await until(() => moves(c).length === 2, "both");
  assert.deepEqual(moves(c), [{ t: "tab", do: "new" }, { t: "tab", do: "close", id: "b" }]);
  assert.equal(warms, 0);
});

test("who only watches takes the controls with the press, and the tab changes once they are here", async () => {
  takeAfter = 200;
  const watching = await open(false);
  tell(watching, A, B);
  await shows(["Inbox", "Invoices"]);
  await tab("Invoices").click();
  assert.deepEqual(await front(), ["Invoices"]);
  await until(() => last() !== watching && moves(last()).length === 1, "the move");
  assert.equal(takes, 1);
  assert.deepEqual(moves(watching), []);
  assert.deepEqual(moves(last()), [{ t: "tab", do: "use", id: "b" }]);
});

test("when the controls can not be had, nothing changes in the browser and it is told", async () => {
  refuseTake = true;
  const c = await open(false);
  tell(c, A, B);
  await shows(["Inbox", "Invoices"]);
  await tab("Invoices").click();
  await until(async () => /You could not take control\. Try again\./.test(await caption()), "the words");
  await inFront("Inbox");
  assert.deepEqual(moves(last()), []);
});

test("from a terminal the tabs stay in the strip; a press on one, or New tab, brings the browser forward first", async () => {
  terminal = true;
  const c = await open(true);
  tell(c, A, B);
  await shows(["Inbox", "Invoices", "check list"]);
  for (const [press, want] of [
    [(): Promise<void> => tab("Invoices").click(), { t: "tab", do: "use", id: "b" }],
    [(): Promise<void> => page.click("[data-a=wplus]").then(() => page.click("[data-a=wnew]")), { t: "tab", do: "new" }],
  ] as const) {
    await tab("check list").click();
    await inFront("check list");
    assert.deepEqual(await names(), ["Inbox", "Invoices", "check list"]);
    const before = ws.conns.length;
    await press();
    await until(() => ws.conns.length > before && moves(last()).length > 0, "the move on a new line");
    assert.deepEqual(moves(last()), [want]);
    assert.equal(await page.locator(".w-live").count(), 1, "the page is there");
  }
  assert.deepEqual(moves(c), []);
});

test("a press when the browser could not be reached opens the line again", async () => {
  const c = await open(true);
  tell(c, A, B);
  await shows(["Inbox", "Invoices"]);
  await tab("Invoices").click();
  await until(() => moves(c).length === 1, "the move");
  const n = ws.conns.length;
  c.terminate();
  await inFront("Inbox");
  await until(() => ws.conns.length > n, "the line again", 6000);
  await ms(100);
  assert.deepEqual(moves(last()), [], "a move that was lost is not sent later");
});

test("an agent without a browser: New tab starts it, and says so when that fails", async () => {
  noBrowser = terminal = true;
  await mount();
  await shows(["check list"]);
  await page.click("[data-a=wplus]");
  await page.click("[data-a=wnew]");
  await until(() => warms === 1, "the browser to start");
  refuseWarm = true;
  await page.click("[data-a=wplus]");
  await page.click("[data-a=wnew]");
  await until(async () => /The browser did not open\. Try again\./.test(await caption()), "the words");
});

test("a browser that sleeps is one tab again, and New tab wakes it", async () => {
  const c = await open(true);
  tell(c, A, B);
  await shows(["Inbox", "Invoices"]);
  asleep = true;
  await page.evaluate(() => window.__fire?.());
  await shows(["Browser, 2 tabs"]);
  await page.click("[data-a=wplus]");
  await page.click("[data-a=wnew]");
  await until(() => warms === 1, "the browser to wake");
});

test("forty tabs on a narrow screen: the one in front is in sight, and the plus and its menu can be pressed", async () => {
  await page.setViewportSize({ width: 420, height: 700 });
  const c = await open(true);
  const many = Array.from({ length: 40 }, (_, i) => ({ id: `t${i}`, title: `Page ${i}` }));
  tell(c, ...many);
  await until(async () => (await names()).length === 40, "all of them");
  tell(c, many[30]!, ...many.filter((_, i) => i !== 30));
  await inFront("Page 30");
  const seen = await page.evaluate(() => {
    const at = (s: string): DOMRect => document.querySelector(s)!.getBoundingClientRect();
    const on = at(".w-tab.on"), plus = at("[data-a=wplus]"), hand = at("[data-a=whand]");
    return { left: on.left >= 0, before: on.right <= plus.left + 1, plus: plus.right <= hand.left + 1 };
  });
  assert.deepEqual(seen, { left: true, before: true, plus: true });
  await page.click("[data-a=wplus]");
  await page.click("[data-a=wnew]");
  await until(() => moves(c).length === 1, "the new tab");
  assert.deepEqual(errors, []);
});

test("a few tabs on a narrow screen: none is cut off, and the menu stays inside the window", async () => {
  terminal = true;
  await page.setViewportSize({ width: 420, height: 700 });
  tell(await open(true), A, B, C);
  await until(async () => (await names()).length === 4, "three tabs and the terminal");
  await page.click("[data-a=wplus]");
  const seen = await page.evaluate(() => {
    const tl = document.querySelector(".w-tl")!, menu = document.querySelector(".w-menu")!.getBoundingClientRect();
    return { cut: tl.scrollWidth - tl.clientWidth, inside: menu.left >= 0 && menu.right <= innerWidth };
  });
  assert.deepEqual(seen, { cut: 0, inside: true });
});
