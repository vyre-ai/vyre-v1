// A real Chrome behind the browser service's own view server: a phone that holds the controls gets the phone version of a page, a computer gets the wide one back.
import test from "node:test";
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { chromium } from "playwright-core";
import type { Cdp } from "../images/agent-computer/agentd/cdp.ts";
import { screenOf } from "../images/space-browser/browserd/phone-screen.ts";
import { createFeed, KIND } from "../images/space-browser/browserd/feed.ts";
import { createSharpener } from "../images/space-browser/browserd/sharpen.ts";
import { createCdpInput, createScreencastHub, startViewServer } from "../images/space-browser/browserd/view.ts";

const PHONE = { t: "screen", width: 390, height: 700 };

const SITE = (name: string) => `<!doctype html><meta name="viewport" content="width=device-width">
<body style="margin:0"><h1>${/Mobile/.test(name) ? "phone version" : "wide version"}</h1>
<input id="f" style="position:absolute;left:20px;top:200px;width:200px;height:40px">
<button id="b" style="position:absolute;left:20px;top:300px;width:200px;height:60px" onclick="this.textContent='pressed'">press</button>`;

async function until<T>(read: () => Promise<T> | T, good: (v: T) => boolean): Promise<T> {
  const end = Date.now() + 10_000;
  for (;;) {
    const v = await read();
    if (good(v) || Date.now() > end) return v;
    await new Promise((r) => setImmediate(r));
  }
}

async function freePort(): Promise<number> {
  const s = http.createServer();
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  const { port } = s.address() as AddressInfo;
  await new Promise((r) => s.close(r));
  return port;
}

async function world(t: TestContext) {
  const site = http.createServer((req, res) => res.writeHead(200, { "content-type": "text/html" }).end(req.url === "/wide" ? `<!doctype html><body style="margin:0;height:2000px">a page not made for phones` : SITE(req.headers["user-agent"] ?? "")));
  await new Promise<void>((r) => site.listen(0, "127.0.0.1", r));
  t.after(() => site.close());
  const browser = await chromium.launch({ args: ["--window-size=1280,800"] });
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: null });
  const page = await context.newPage();
  await page.goto(`http://127.0.0.1:${(site.address() as AddressInfo).port}/`);
  /** What each connection was asked for, in order. */
  const lines: string[][] = [];
  const attach = async (): Promise<Cdp> => {
    const s = await context.newCDPSession(page);
    const asked: string[] = [];
    lines.push(asked);
    return {
      // gives up after `ms`, as the real connection does: a picture interrupted by a reload is never answered
      send: (method: string, params?: object, ms = 30_000) => {
        asked.push(method);
        let timer: ReturnType<typeof setTimeout>;
        const late = new Promise((_, no) => (timer = setTimeout(() => no(new Error(method + " timed out")), ms)));
        return Promise.race([s.send(method as never, params as never), late]).finally(() => clearTimeout(timer));
      },
      on: (event: string, fn: (p: Record<string, unknown>) => void) => void s.on(event as never, fn as never),
      close: () => void s.detach().catch(() => "the page is already gone"),
    } as unknown as Cdp;
  };
  let holds = true;
  const hub = createScreencastHub({ chrome: () => ({ tabs: async () => [{ id: "one", url: page.url(), title: "" }], attach }), wake: async () => undefined, lingerMs: 0 });
  const port = await freePort();
  const views = startViewServer({
    port,
    encoder: null,
    address: () => "127.0.0.1",
    viewOf: () => ({ hub, input: createCdpInput(attach), tab: async () => undefined, takenOver: () => holds, onInput: () => undefined }),
  });
  t.after(() => views.close());
  const open = async () => {
    const got: Array<{ t: string; seq?: number }> = [];
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?t=${views.mint("one")}`);
    ws.onmessage = (e) => {
      if (typeof e.data === "string") got.push(JSON.parse(e.data) as { t: string });
    };
    t.after(() => ws.close());
    await new Promise((r) => (ws.onopen = r));
    let seq = 0;
    /** Send, and wait for the answer to it. */
    const say = async (m: object) => {
      const n = ++seq;
      ws.send(JSON.stringify({ ...m, seq: n }));
      return (await until(() => got.find((g) => g.seq === n), Boolean))?.t;
    };
    return { say, close: () => ws.close() };
  };
  const look = () => page.evaluate(() => `${innerWidth} ${document.querySelector("h1")?.textContent}`).catch(() => "loading");
  const shows = async (want: string) => assert.equal(await until(look, (v) => v === want), want);
  return { hub, lines, page, open, shows, giveBack: () => ((holds = false), void hub.setScreen(null)), watchOnly: () => (holds = false) };
}

test("a phone with the controls gets a phone's width and name, and closing it brings the wide page back", async (t) => {
  const w = await world(t);
  await w.shows("1280 wide version");
  const phone = await w.open();
  assert.equal(await phone.say(PHONE), "ack");
  await w.shows("390 wide version");
  // the site sends its phone version the next time the page is asked for
  await w.page.reload();
  await w.shows("390 phone version");
  phone.close();
  await w.shows("1280 phone version");
  await w.page.reload();
  await w.shows("1280 wide version");
});

test("on a page not made for phones, a press lands where the finger was", async (t) => {
  const w = await world(t);
  await w.page.goto(new URL("/wide", w.page.url()).href);
  const phone = await w.open();
  await phone.say(PHONE);
  await w.shows("980 undefined");
  await w.page.evaluate(() => addEventListener("click", (e) => document.body.setAttribute("data-at", `${e.clientX * visualViewport!.scale} ${e.clientY * visualViewport!.scale}`)));
  // the zoom is read from the picture's own note, so wait for one of this page
  await until(() => w.hub.scale().x, (x) => x < 0.5);
  const at = { x: 195, y: 300, w: 390, h: 700 };
  await phone.say({ t: "move", ...at });
  await phone.say({ t: "down", n: 1 });
  await phone.say({ t: "up", n: 1 });
  const got = await until(() => w.page.evaluate(() => document.body.getAttribute("data-at")), Boolean);
  const [x, y] = got!.split(" ").map(Number);
  assert.ok(Math.abs(x! - 195) < 3 && Math.abs(y! - 300) < 3, `the press landed at ${got}, the finger was at 195 300`);
});

test("the same page opened on a computer after the phone left is wide", async (t) => {
  const w = await world(t);
  const phone = await w.open();
  await phone.say(PHONE);
  await w.shows("390 wide version");
  phone.close();
  await w.open();
  await w.shows("1280 wide version");
});

test("somebody else opening the view while the phone holds the controls leaves the phone's page narrow", async (t) => {
  const w = await world(t);
  const phone = await w.open();
  await phone.say(PHONE);
  await w.shows("390 wide version");
  const other = await w.open();
  await other.say({ t: "ping" });
  await phone.say({ t: "ping" });
  assert.deepEqual(w.hub.scale(780), { x: 2, y: 2 });
  // a picture stretched to another shape than the page is undone each way on its own
  assert.equal(w.hub.scale(780, 390 * 4).x, 2);
  assert.ok(w.hub.scale(780, 390 * 4).y > 0);
});

test("typed text is never thrown away: a rich box, a box in a frame, a box the page keeps in step", async (t) => {
  const w = await world(t);
  await w.page.evaluate(() => {
    document.body.insertAdjacentHTML("beforeend", `<div contenteditable id="ed" style="height:40px;width:200px"></div><iframe id="fr" srcdoc="<input id=c>"></iframe>`);
    document.getElementById("f")!.addEventListener("input", (e) => (e.target as HTMLInputElement).setAttribute("value", (e.target as HTMLInputElement).value));
  });
  await w.page.locator("#ed").pressSequentially("a long mail half written");
  await w.page.frameLocator("#fr").locator("#c").fill("4242");
  await w.page.locator("#f").pressSequentially("half typed");
  const typed = async () => [await w.page.textContent("#ed"), await w.page.frameLocator("#fr").locator("#c").inputValue(), await w.page.inputValue("#f")];
  const phone = await w.open();
  await phone.say(PHONE);
  await w.shows("390 wide version");
  w.giveBack();
  await w.shows("1280 wide version");
  assert.deepEqual(await typed(), ["a long mail half written", "4242", "half typed"]);
  assert.equal(w.lines.some((l) => l.includes("Page.reload")), false);
});

test("somebody who only watches changes nothing", async (t) => {
  const w = await world(t);
  w.watchOnly();
  const phone = await w.open();
  assert.equal(await phone.say(PHONE), "refused");
  await w.shows("1280 wide version");
});

test("a press from a phone lands on the button it was on, and typed text is kept through a give back", async (t) => {
  const w = await world(t);
  const phone = await w.open();
  await phone.say(PHONE);
  await w.shows("390 wide version");
  // a phone's pictures come in two sizes, the page's own and twice it: a press says which one it was on
  const press = async (x: number, y: number, w: number) => {
    await phone.say({ t: "move", x, y, w });
    await phone.say({ t: "down", n: 1 });
    await phone.say({ t: "up", n: 1 });
  };
  // Chrome drops a press on a page it has not drawn yet, so it is pressed until it takes: a person presses what they see
  const pressUntil = async (x: number, y: number, width: number, read: () => Promise<unknown>, want: unknown) =>
    assert.equal(await until(async () => (await press(x, y, width), read()), (v) => v === want), want);
  await pressUntil(120, 660, 780, () => w.page.textContent("#b"), "pressed");
  await pressUntil(60, 220, 390, () => w.page.evaluate(() => document.activeElement?.id), "f");
  await phone.say({ t: "type", text: "half typed" });
  assert.equal(await w.page.inputValue("#f"), "half typed");
  w.giveBack();
  assert.equal(await until(() => w.page.evaluate(() => innerWidth), (v) => v === 1280), 1280);
  assert.equal(await w.page.inputValue("#f"), "half typed");
});

test("a computer's sharp screen is kept, up to two pixels a point", () => {
  const desk = { desk: true, width: 900, height: 625 };
  assert.deepEqual(screenOf({ ...desk, scale: 2 }), { ...desk, scale: 2 });
  for (const scale of [1, 3, "2", undefined]) assert.deepEqual(screenOf({ ...desk, scale }), desk);
});

test("a still page gets one sharp picture, and a blinking cursor is never shown soft again", async () => {
  const shown: string[] = [];
  let page = "a";
  let takes = 0;
  const s = createSharpener(async () => {
    takes += 1;
    // what Chrome does when asked: a frame of its own doing, then the old one
    s.frame(Buffer.from("echo"));
    s.frame(Buffer.from(page));
    return Buffer.from(page.toUpperCase());
  }, (jpeg) => shown.push(String(jpeg)), 20, async () => undefined);
  const turn = async (to: string, then: number): Promise<void> => {
    page = to;
    s.frame(Buffer.from(to));
    await until(async () => shown.length, (n) => n === then);
  };
  await turn("a", 2);
  await turn("b", 4);
  await turn("a", 5);
  await turn("b", 6);
  s.close();
  assert.deepEqual(shown, ["a", "A", "b", "B", "A", "B"]);
  assert.equal(takes, 2);
});

test("after the person presses or types, a page that looks as before goes out soft and fast again", async () => {
  const shown: string[] = [];
  let page = "a";
  const s = createSharpener(async () => Buffer.from(page.toUpperCase()), (jpeg) => shown.push(String(jpeg)), 20, async () => undefined);
  const turn = async (to: string, then: number): Promise<void> => {
    page = to;
    s.frame(Buffer.from(to));
    await until(async () => shown.length, (n) => n === then);
  };
  await turn("a", 2);
  await turn("b", 4);
  s.touched();
  await turn("a", 6);
  s.close();
  assert.deepEqual(shown, ["a", "A", "b", "B", "a", "A"]);
});

test("a sharp picture goes to a video viewer as a picture, and nothing soft follows it", async () => {
  const sent: number[] = [];
  let pushed = 0;
  const feed = createFeed((b) => sent.push(b[0]!), () => ({ push: () => void (pushed += 1), close: () => undefined }), 20);
  feed.view(true);
  feed.picture(Buffer.from("big"), true);
  feed.close();
  assert.deepEqual(sent, [KIND.jpeg]);
  assert.equal(pushed, 0);
});

test("the screen is told how far the page is scrolled, so it can move the picture before the next one comes", async (t) => {
  const w = await world(t);
  await w.page.evaluate(() => (document.body.style.height = "4000px"));
  const told: number[] = [];
  const stop = w.hub.watch(() => undefined, undefined, undefined, (y) => void told.push(y));
  t.after(stop);
  await until(() => w.hub.latest(), Boolean);
  await w.page.evaluate(() => scrollTo(0, 600));
  assert.equal(await until(() => told.at(-1), (y) => y === 600), 600);
});
