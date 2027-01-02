// The address row above an agent's live page, end to end in headless Chromium: the surface on live.ts's capabilities, a fake Space, and a real WebSocket in the place of the agent's browser.
import test from "node:test";
import assert from "node:assert/strict";
import type { Browser, Page } from "playwright-core";
import { parts, toAddress } from "./address.ts";
import { keyMessages } from "./liveview.ts";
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
let takeAfter = 0;
let refuseTake = false;
let tabs = 1;
let takes = 0;
/** How often the page asked for a line: each gets a ticket with its number. */
let streams = 0;
let reads = 0;

test.before(async () => {
  ws = await startWsServer(await buildPage());
  const { chromium } = await import("playwright-core");
  browser = await chromium.launch({ executablePath: chromePath(chromium.executablePath()), args: ["--no-sandbox"] });
  page = await (await browser.newContext({ viewport: { width: 1000, height: 700 } })).newPage();
  await page.exposeFunction("__call", async (cap: string) => {
    switch (cap) {
      case "computers.browser.profiles":
        reads++;
        return { profiles: [{ agentId: "agt_sage", running: true, tabs, busy: false, viewers: 1, state: "running", access: "owner", ...(holder ? { takeoverBy: holder } : {}) }], maxRunning: 4 };
      case "agents.get":
        return { agent: { agentId: "agt_sage", name: "Sage" } };
      case "terminal.list":
        return { terminals: [] };
      case "computers.browser.stream":
        return { url: "/mjpeg", ws: `ws://127.0.0.1:${ws.port}/s?t=${++streams}`, width: 1280, height: 800, expiresAt: 1 };
      case "computers.browser.take_over":
        takes++;
        await ms(takeAfter);
        if (refuseTake) throw new Error("held by someone else");
        holder = "usr_me";
        return { profile: {} };
      case "computers.browser.give_back":
        holder = undefined;
        return { profile: {} };
      default:
        throw new Error("no " + cap);
    }
  });
  page.setDefaultTimeout(5000);
  await page.goto(`http://127.0.0.1:${ws.port}/`);
});
test.beforeEach(() => {
  holder = undefined;
  refuseTake = false;
  takeAfter = takes = reads = 0;
  tabs = 1;
});
test.after(async () => {
  await browser?.close();
  ws?.close();
});

const BOX = "[data-in=adr]";
const said = (c: Conn, p: { url: string; back?: boolean; forward?: boolean }): void => c.sendText(JSON.stringify({ t: "page", back: false, forward: false, ...p }));
const answer = (c: Conn, m: Record<string, unknown>): void => c.sendText(JSON.stringify(m));
const goes = (c: Conn): Array<Record<string, unknown>> => c.messages.filter((m) => m["t"] === "go").map(({ seq: _seq, ...m }) => m);
// what reaches the browser: not the keep-alive, nor what the screen says about its own picture (video, how far it got)
const reached = (c: Conn): Array<Record<string, unknown>> => c.messages.filter((m) => !["ping", "view", "seen", "screen"].includes(m["t"] as string));
const shows = async (): Promise<string> => (await page.textContent(".w-au span")) ?? "";
const caption = async (): Promise<string> => (await page.textContent(".w-cap")) ?? "";
const value = (): Promise<string> => page.inputValue(BOX);
/** Opens the agent's browser; the last socket is the one in use. */
async function open(held: boolean): Promise<Conn> {
  if (held) holder = "usr_me";
  const n = ws.conns.length;
  await page.evaluate(() => window.__bootLive({ id: "agt_sage", me: "usr_me" }));
  await until(() => ws.conns.length > n, "the socket");
  // the page may open a line that only watches before it knows who holds the controls, and closes it again: the one that stays has the last ticket asked for
  if (held) await page.waitForSelector("[data-a=whand][aria-pressed=true]");
  await until(() => ws.conns.at(-1)!.ticket === String(streams), "the line that stays");
  return ws.conns.at(-1)!;
}

test("what is typed becomes an address or a search", () => {
  const q = (s: string): string => `https://duckduckgo.com/?q=${encodeURIComponent(s)}`;
  const cases: Array<[string, string | null]> = [
    ["", null],
    ["   ", null],
    ["example.com", "https://example.com/"],
    [" example.com/a?b=c#d ", "https://example.com/a?b=c#d"],
    ["HTTP://example.com", "http://example.com/"],
    ["https://example.com/x y", q("https://example.com/x y")],
    ["medium.com/@sage", "https://medium.com/@sage"],
    ["localhost:3000/x", "http://localhost:3000/x"],
    ["192.168.1.4", "http://192.168.1.4/"],
    ["[::1]:80", "http://[::1]/"],
    ["printer:8080", "http://printer:8080/"],
    ["münchen.de", "https://xn--mnchen-3ya.de/"],
    ["cats", q("cats")],
    ["best cats & dogs", q("best cats & dogs")],
    ["sage@example.com", q("sage@example.com")],
    ["name:pass@example.com", q("name:pass@example.com")],
    ["javascript:alert(1)", q("javascript:alert(1)")],
    ["file:///etc/passwd", q("file:///etc/passwd")],
    ["data:text/html,x", q("data:text/html,x")],
    ["3.14", q("3.14")],
    ["https://", q("https://")],
  ];
  for (const [typed, to] of cases) assert.equal(toAddress(typed), to, typed);
  assert.deepEqual(parts("https://example.com/"), { site: "example.com", rest: "" });
  assert.deepEqual(parts("http://example.com/a?b"), { site: "http://example.com", rest: "/a?b" });
  assert.deepEqual(parts("https://example.com?b"), { site: "example.com", rest: "?b" });
});

test("the keys go by the names the agent's browser knows; one it does not know is not sent", () => {
  const name = (key: string, more = {}): unknown => keyMessages({ key, ...more })[0]?.["name"];
  assert.deepEqual(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", "Enter", "Backspace", "Delete"].map((k) => name(k)), ["Left", "Right", "Up", "Down", "Page_Up", "Page_Down", "Home", "End", "Enter", "Backspace", "Delete"]);
  for (const k of ["Shift", "Control", "F5", "CapsLock", "Dead"]) assert.deepEqual(keyMessages({ key: k }), [], k);
  assert.deepEqual(keyMessages({ key: "c", metaKey: true })[0], { t: "key", name: "c", down: true, mods: 2 }, "Command C copies from the page");
  assert.deepEqual(keyMessages({ key: "r", metaKey: true }), [], "the rest stays the app's");
});

test("the row says where the page is, as plain text, and only offers Back and Forward when there is such a page", async () => {
  const c = await open(true);
  assert.match(await shows(), /Search or type an address/);
  assert.equal(await page.locator("[data-go=back]").isDisabled(), true);
  said(c, { url: "https://example.com/a?b=<b>c</b>", back: true });
  await until(async () => (await shows()) === "example.com/a?b=<b>c</b>", "the address");
  assert.equal(await page.locator(".w-au b").count(), 0);
  assert.equal(await page.locator("[data-go=forward]").isDisabled(), true);
  await page.click("[data-go=back]");
  await until(() => goes(c).length === 1, "back");
  said(c, { url: "https://example.com/", forward: true });
  await until(async () => (await shows()) === "example.com", "the page before");
  assert.equal(await page.locator("[data-go=back]").isDisabled(), true);
  await page.click("[data-go=forward]");
  await page.click("[data-go=reload]");
  await until(() => goes(c).length === 3, "all three");
  assert.deepEqual(goes(c), [{ t: "go", to: "back" }, { t: "go", to: "forward" }, { t: "go", to: "reload" }]);
});

test("a press in the line selects the whole address; Enter goes there, shows it at once, and the keyboard goes to the page", async () => {
  const c = await open(true);
  said(c, { url: "https://example.com/old" });
  await until(async () => /old/.test(await shows()), "the address");
  await page.click(BOX);
  assert.equal(await value(), "https://example.com/old");
  await page.keyboard.type("vyre.run/docs");
  await page.keyboard.press("Enter");
  assert.equal(await shows(), "vyre.run/docs");
  await until(() => goes(c).length === 1, "the move");
  assert.deepEqual(goes(c), [{ t: "go", to: "url", url: "https://vyre.run/docs" }]);
  await page.keyboard.type("a");
  await until(() => c.messages.some((m) => m["t"] === "type"), "a letter for the page");
  await ms(100);
  assert.equal(await shows(), "vyre.run/docs", "the old address does not come back while the page is on its way");
  // the browser says where the page is before it answers the move
  said(c, { url: "https://www.vyre.run/docs/" });
  answer(c, { t: "ack", seq: c.messages.find((m) => m["t"] === "go")!["seq"] });
  await until(async () => (await shows()) === "www.vyre.run/docs/", "where it ended up");
});

test("a move that is answered while the page stayed where it was shows where it still is", async () => {
  const c = await open(true);
  said(c, { url: "https://example.com/old" });
  await until(async () => /old/.test(await shows()), "the address");
  await page.click(BOX);
  await page.keyboard.type("vyre.run/file.zip");
  await page.keyboard.press("Enter");
  await until(() => goes(c).length === 1, "the move");
  assert.equal(await shows(), "vyre.run/file.zip");
  answer(c, { t: "ack", seq: c.messages.find((m) => m["t"] === "go")!["seq"] });
  await until(async () => (await shows()) === "example.com/old", "the page that is still open");
});

test("Escape puts the address back and sends nothing; an empty line goes nowhere", async () => {
  const c = await open(true);
  said(c, { url: "https://example.com/" });
  await until(async () => (await shows()) === "example.com", "the address");
  await page.click(BOX);
  await page.keyboard.type("other.com");
  await page.keyboard.press("Escape");
  assert.equal(await value(), "https://example.com/");
  await page.click(BOX);
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Enter");
  await ms(100);
  assert.deepEqual(reached(c), []);
});

test("what is being typed stays, with the cursor, when the page moves and when the screen around it is drawn again", async () => {
  const c = await open(true);
  await page.click(BOX);
  await page.keyboard.type("exmple");
  for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowLeft");
  said(c, { url: "https://news.example/" });
  await until(async () => (await shows()) === "news.example", "the page moved");
  tabs = 5;
  await page.evaluate(() => window.__fire?.());
  await until(async () => /5 tabs/.test((await page.textContent(".w-tab.on .w-tt")) ?? ""), "the strip drawn again");
  await page.keyboard.type("a");
  assert.equal(await value(), "example");
});

test("without the controls Enter takes them, and the page goes there once they are here, before what is typed after it", async () => {
  takeAfter = 300;
  const watching = await open(false);
  await page.click(BOX);
  await page.keyboard.type("example.com");
  assert.equal(takes, 0, "typing alone takes nothing");
  await page.keyboard.press("Enter");
  await page.keyboard.type("hi");
  await until(() => goes(ws.conns.at(-1)!).length === 1, "the move");
  const c = ws.conns.at(-1)!;
  assert.notEqual(c, watching);
  assert.equal(takes, 1);
  assert.deepEqual(goes(watching), []);
  await until(() => reached(c).length === 3, "the letters");
  assert.deepEqual(reached(c).map((m) => m["t"]), ["go", "type", "type"]);
  assert.equal(await shows(), "example.com");
});

test("when the controls can not be had, the page goes nowhere, the line says where it is, and it is told", async () => {
  takeAfter = 200;
  refuseTake = true;
  const c = await open(false);
  said(c, { url: "https://example.com/" });
  await until(async () => (await shows()) === "example.com", "the address");
  await page.click(BOX);
  await page.keyboard.type("other.com");
  await page.keyboard.press("Enter");
  assert.equal(await shows(), "other.com");
  await until(async () => /You could not take control\. Try again\./.test(await caption()), "the words");
  assert.equal(await shows(), "example.com");
  assert.deepEqual(goes(c), []);
});

test("one refused input says so and leaves the controls; the controls that are lost are read again", async () => {
  const c = await open(true);
  said(c, { url: "https://example.com/" });
  await until(async () => (await shows()) === "example.com", "the address");
  await page.click(BOX);
  await page.keyboard.type("bad.example");
  await page.keyboard.press("Enter");
  await until(() => goes(c).length === 1, "the move");
  const before = reads;
  answer(c, { t: "refused", seq: c.messages.find((m) => m["t"] === "go")!["seq"], reason: "That did not work." });
  await until(async () => /That did not work\./.test(await caption()), "the words");
  assert.equal(await shows(), "example.com");
  assert.equal(await page.locator("[data-a=whand].on").count(), 1, "the controls are still theirs");
  assert.equal(reads, before);
  await page.keyboard.type("a");
  await until(() => c.messages.some((m) => m["t"] === "type"), "a letter");
  answer(c, { t: "ack", seq: c.messages.find((m) => m["t"] === "type")!["seq"] });
  await until(async () => /You have control/.test(await caption()), "the words are over with the next thing that works");
  holder = "usr_other";
  answer(c, { t: "refused", seq: 99, reason: "Someone else has the controls.", lost: true });
  await until(async () => (await page.locator("[data-a=whand].on").count()) === 0, "the controls are gone");
});

test("an address on its way when the line breaks is not sent later", async () => {
  const c = await open(true);
  said(c, { url: "https://example.com/" });
  await until(async () => (await shows()) === "example.com", "the address");
  await page.click(BOX);
  await page.keyboard.type("other.com");
  await page.keyboard.press("Enter");
  await until(() => goes(c).length === 1, "the move");
  const n = ws.conns.length;
  c.terminate();
  await until(async () => (await shows()) === "example.com", "where the page was");
  await until(() => ws.conns.length > n, "the line again", 6000);
  await ms(100);
  assert.deepEqual(goes(ws.conns.at(-1)!), []);
});
