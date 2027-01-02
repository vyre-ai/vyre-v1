// Work on live data, end to end in headless Chromium: the surface mounted on live.ts's capabilities, a fake Space behind the capability client, and a real WebSocket serving the browser's frames.
// What it proves: the real page area is the live picture (frames paint on a canvas), a press takes control and opens the view again on a new ticket, a press and a key under control reach the page
// as browserd wants them (move, down, up, type), and handing back closes the controlling view. The Space is fake; nothing here reaches a real browser.
import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import type { Browser, Page } from "playwright-core";
import { chromePath } from "./tests/chrome.ts";
import { buildPage } from "./tests/page.ts";
import { startWsServer } from "./tests/ws-server.ts";
import type { WsServer } from "./tests/ws-server.ts";
// the page it opens, built by esbuild from this path
import type {} from "./tests/entry.ts";

const ms = (n: number): Promise<void> => new Promise((r) => setTimeout(r, n));
async function until(f: () => boolean | Promise<boolean>, what: string, limit = 4000): Promise<void> {
  for (let i = 0; i < limit / 25; i++) {
    if (await f()) return;
    await ms(25);
  }
  assert.fail(`timed out waiting for ${what} (sockets so far: ${conns.length}, calls: ${calls.map((c) => c.cap).join(",")})`);
}

let browser: Browser;
let page: Page;
let ws: WsServer;
let conns: WsServer["conns"] = [];
const calls: Array<{ cap: string; input: unknown }> = [];
let takeoverBy: string | undefined;
let port = 0;
/** The one terminal of the Space, when a test opens one; the surface hears of a take-over only `hearAfter` ms later, as in the real app. */
let term: { terminalId: string; name: string; host: string; agentId: string; state: string; exitCode: null; heldBy?: string; elsewhere?: boolean } | undefined;
let hearAfter = 0;
/** The news of a take-over never comes: the line to the Space is slow or broken. */
let deaf = false;
/** A second terminal, when a test needs one. */
let other: typeof term;
const termOf = (input: unknown): NonNullable<typeof term> => (other && (input as { terminalId?: string }).terminalId === other.terminalId ? other : term!);
/** How long the Space takes to answer a take-over, and whether it refuses it. */
let takeAfter = 0;
let refuseTake = false;
/** A take-over of the first terminal waits for the test to say when, so no clock decides which press comes first. */
let takeHeld: Promise<void> | undefined;
function holdTake(): () => void {
  let answer = (): void => {};
  takeHeld = new Promise<void>((r) => (answer = r));
  return () => {
    takeHeld = undefined;
    answer();
  };
}
/** How long after the news of a take-over in the browser its answer comes, and whether that answer is lost. */
let answerAfter = 0;
let answerLost = false;
/** The pass a take-over answers with: with it the open line takes the input. A Space from before it gives none, and the view opens again. */
let pass: string | undefined;
/** The lines the terminal took: only from the one who holds it. */
const sent: string[] = [];
/** What happens to one line on its way: it takes long, or it never arrives. */
const slow = new Map<string, number>();
const lost = new Set<string>();
let sageTabs = 3;
const fire = (after = 0): void => void setTimeout(() => void page.evaluate(() => window.__fire?.()), after);
let tickets = 0;
/** How long every answer takes. */
let stall = 0;
/** What an ordinary read of the terminal answers, and whether the Space offers it as a live line. */
let reads = "$ ";
let lineOpen = false;

/** What the Space says to work that needs a license, when it has none. */
let unlicensed = "";

test.before(async () => {
  const html = await buildPage();
  ws = await startWsServer(html);
  conns = ws.conns;
  port = ws.port;
  const { chromium } = await import("playwright-core");
  browser = await chromium.launch({ executablePath: chromePath(chromium.executablePath()), args: ["--no-sandbox"] });
  page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  await page.exposeFunction("__call", async (cap: string, input: unknown) => {
    calls.push({ cap, input });
    if (stall) await ms(stall);
    if (unlicensed && /\.(take_over|open|warm)$/.test(cap)) return { refusal: { code: "permission.license_required", message: unlicensed } };
    switch (cap) {
      case "computers.browser.profiles":
        return { profiles: [{ agentId: "agt_sage", running: true, tabs: sageTabs, busy: !takeoverBy, viewers: 1, state: "running", line: "Sage is checking 94 new emails, 61 done", access: "owner", ...(takeoverBy ? { takeoverBy } : {}) }], maxRunning: 4 };
      case "agents.get":
        return { agent: { agentId: "agt_sage", name: "Sage" } };
      case "terminal.list":
        return { terminals: [term, other].filter((x) => x) };
      case "terminal.workspace_list":
        return { rows: [{ kind: "terminal", id: term?.terminalId, closesAt: Date.now() + 5 * 60_000 }] };
      case "terminal.read":
        return { text: reads };
      case "terminal.stream":
        if (!lineOpen) throw new Error("no live line");
        return { ws: `ws://127.0.0.1:${port}/s`, ticket: `one-use-${++tickets}`, expiresAt: 1 };
      case "terminal.get":
        return { terminal: termOf(input) };
      case "terminal.take_over":
        if (termOf(input) === other) {
          other!.heldBy = "usr_me"; // the second one is given at once
          fire();
          return { terminal: other };
        }
        await (takeHeld ?? ms(takeAfter));
        if (refuseTake) throw new Error("held by someone else");
        term!.heldBy = "usr_me";
        if (!deaf) fire(hearAfter);
        return { terminal: term };
      case "terminal.give_back":
        termOf(input).heldBy = undefined;
        fire();
        return { terminal: termOf(input) };
      case "terminal.input":
        if (term?.heldBy !== "usr_me") throw new Error("not held");
        await ms(slow.get((input as { data: string }).data) ?? 0);
        if (lost.has((input as { data: string }).data)) throw new Error("gone");
        sent.push((input as { data: string }).data);
        return {};
      case "computers.browser.pointer":
        return { state: "live", pointer: { seq: 1, tool: "click", x: 320, y: 200, at: 1 } };
      case "computers.browser.stream":
        return { url: "/mjpeg", ws: `ws://127.0.0.1:${port}/s?t=${++tickets}`, width: 1280, height: 800, expiresAt: 1 };
      case "computers.browser.take_over":
        await ms(takeAfter);
        if (refuseTake) throw new Error("held by someone else");
        takeoverBy = "usr_me";
        if (!deaf) fire();
        await ms(answerAfter);
        if (answerLost) throw new Error("the answer never came");
        return { profile: {}, ...(pass ? { ticket: pass } : {}) };
      case "computers.browser.give_back":
        takeoverBy = undefined;
        if (!deaf) fire();
        return { profile: {} };
      default:
        throw new Error("no " + cap);
    }
  });
  page.setDefaultTimeout(5000);
  await page.goto(`http://127.0.0.1:${port}/`);
});
/** One test that fails leaves nothing behind for the next. */
test.beforeEach(() => {
  deaf = refuseTake = false;
  hearAfter = takeAfter = 0;
  takeHeld = undefined;
  slow.clear();
  lost.clear();
  term = other = undefined;
  takeoverBy = undefined;
  stall = 0;
  pass = undefined;
  answerAfter = 0;
  answerLost = false;
  unlicensed = "";
});
test.after(async () => {
  await browser?.close();
  ws?.close();
});

const jpeg = (): Promise<string> =>
  page.evaluate(async () => {
    const c = document.createElement("canvas");
    c.width = 8;
    c.height = 8;
    c.getContext("2d")!.fillRect(0, 0, 8, 8);
    const b = await new Promise<Blob>((r) => c.toBlob((x) => r(x!), "image/jpeg"));
    const u = new Uint8Array(await b.arrayBuffer());
    let s = "";
    u.forEach((x) => (s += String.fromCharCode(x)));
    return btoa(s);
  });

test("the page area is the live picture; a press takes control and opens the view again; presses and keys reach the page; after giving back the picture stays and nothing is sent", async () => {
  await page.evaluate(() => window.__bootLive({ id: "agt_sage", me: "usr_me" }));
  await page.waitForSelector(".w-live canvas");

  // the strip, the capsule: from the Space's own words
  assert.match((await page.textContent(".w-tab.on .w-tt")) ?? "", /Browser, 3 tabs/);
  assert.match((await page.textContent(".w-cap")) ?? "", /Sage is checking 94 new emails, 61 done/);
  assert.equal(await page.locator(".w-tab").count(), 1);

  // watching: one socket, frames paint
  await until(() => conns.length === 1, "the watching socket");
  conns[0]!.sendBinary(Buffer.from(await jpeg(), "base64"));
  await until(() => page.evaluate(() => document.querySelector<HTMLCanvasElement>(".w-live-c")!.width > 0), "a frame on the canvas");
  assert.ok(await page.evaluate(() => getComputedStyle(document.querySelector("[data-ptr]")!).display === "block"), "the agent's pointer is on the page");

  // a press in the page takes control; the view opens again on a new ticket
  await page.click(".w-live");
  await until(() => calls.some((c) => c.cap === "computers.browser.take_over"), "take_over");
  assert.deepEqual(calls.find((c) => c.cap === "computers.browser.take_over")!.input, { agentId: "agt_sage" });
  await page.waitForSelector("[data-a=whand].on");
  assert.match((await page.textContent(".w-cap")) ?? "", /You have control/);
  await until(() => conns.length === 2, "the controlling socket");
  assert.equal(conns[0]!.closed, true, "the watching socket is let go");
  await until(() => page.evaluate(() => document.querySelectorAll(".w-live").length === 1), "one live view");

  // the press that took control is not lost: it reaches the page once the controls are there
  await until(() => conns[1]!.messages.some((m) => m["t"] === "up"), "the first press");
  assert.deepEqual(conns[1]!.messages.filter((m) => ["move", "down", "up"].includes(String(m["t"]))).map((m) => m["t"]), ["move", "down", "up"]);
  const before = conns[1]!.messages.length;

  // under control: a press is move, down, up in the page's own units; a key is text
  const box = (await page.locator(".w-live").boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await until(() => conns[1]!.messages.slice(before).some((m) => m["t"] === "up"), "the press");
  const pointer = conns[1]!.messages.slice(before).filter((m) => ["move", "down", "up"].includes(String(m["t"])));
  // the pointer is followed as it moves, so there may be moves before; a press and a release each go with the place they happened at
  const press = pointer.slice(pointer.findIndex((m) => m["t"] === "down") - 1);
  assert.deepEqual(press.map((m) => m["t"]), ["move", "down", "move", "up"]);
  assert.ok(Math.abs(Number(press[0]!["x"]) - 640) <= 2 && Math.abs(Number(press[0]!["y"]) - 400) <= 2, `the middle of the page is the middle of the frame: ${JSON.stringify(press[0])}`);
  assert.equal(press[1]!["n"], 1, "browserd numbers the left button 1");
  await page.keyboard.type("a");
  await until(() => conns[1]!.messages.some((m) => m["t"] === "type"), "the key");
  assert.deepEqual(conns[1]!.messages.find((m) => m["t"] === "type")!["text"], "a");
  // what a person did is numbered; the reader's own messages are all 0
  assert.ok(conns[1]!.messages.filter((m) => m["seq"] !== 0).every((m, i, a) => i === 0 || Number(m["seq"]) > Number(a[i - 1]!["seq"])), "messages are numbered in order");

  // the person's own pointer replaces the agent's
  assert.ok(await page.evaluate(() => getComputedStyle(document.querySelector("[data-ptr]")!).display === "none"));

  // giving back
  await page.click("[data-a=whand]");
  await until(() => calls.some((c) => c.cap === "computers.browser.give_back"), "give_back");
  await page.waitForSelector("[data-a=whand]:not(.on)");
  const sent = conns[1]!.messages.length;
  await page.keyboard.type("b");
  await ms(100);
  assert.equal(conns[1]!.messages.length, sent, "without control nothing is sent");
  assert.equal(conns.length, 2, "the picture stays on its line");
  assert.equal(conns[1]!.closed, false);
  assert.deepEqual(await page.evaluate(() => window.__log.map((l) => (l.value as { type?: string }).type)), ["control", "giveback"]);
});

const typed = (c: WsServer["conns"][number]): string => c.messages.filter((m) => m["t"] === "type").map((m) => String(m["text"])).join("");
const inThePage = (): Promise<boolean> => page.evaluate(() => document.activeElement?.classList.contains("w-live") === true);

test("the hand on the browser: control is there when the Space says yes, though no news comes; what is typed meanwhile reaches the page, whole and in order; giving back is seen at once too", async () => {
  deaf = true;
  takeAfter = 300;
  const n = conns.length;
  await page.evaluate(() => window.__bootLive({ id: "agt_sage", me: "usr_me" }));
  await until(() => conns.length === n + 1, "the watching socket");
  await page.click("[data-a=whand]");
  await page.keyboard.type("hello");
  await page.waitForSelector("[data-a=whand].on");
  await until(() => conns.length === n + 2, "the controlling socket");
  await page.keyboard.type(" there");
  await until(() => typed(conns[n + 1]!) === "hello there", "every letter, in order");
  assert.equal(typed(conns[n]!), "", "nothing goes to the view that only watches");
  await page.click("[data-a=whand]");
  await page.waitForSelector("[data-a=whand]:not(.on)");
  await page.keyboard.type("x");
  await ms(100);
  assert.equal(typed(conns[n + 1]!), "hello there", "without control nothing is sent");
  assert.equal(conns.length, n + 2, "the picture stays on its line");
});

test("with a pass the open line takes the input: nothing opens again, the pass goes first and what was typed follows it whole; after giving back the picture stays and nothing typed is sent; the next hand uses the same line again", async () => {
  pass = "the-pass";
  takeAfter = 200;
  const n = conns.length;
  await page.evaluate(() => window.__bootLive({ id: "agt_sage", me: "usr_me" }));
  await until(() => conns.length === n + 1, "the watching socket");
  conns[n]!.sendBinary(Buffer.from(await jpeg(), "base64"));
  await page.click("[data-a=whand]");
  await page.keyboard.type("hello");
  await page.waitForSelector("[data-a=whand].on");
  await page.keyboard.type(" there");
  await until(() => typed(conns[n]!) === "hello there", "every letter, in order, on the first line");
  const got = conns[n]!.messages.filter((m) => ["control", "type"].includes(String(m["t"])));
  assert.deepEqual([got[0]!["t"], got[0]!["ticket"]], ["control", "the-pass"], "the pass goes before the first letter");
  assert.equal(got.filter((m) => m["t"] === "control").length, 1);
  await ms(300);
  assert.equal(conns.length, n + 1, "no second line");
  assert.equal(conns[n]!.closed, false);
  await page.click("[data-a=whand]");
  await page.waitForSelector("[data-a=whand]:not(.on)");
  await page.keyboard.type("x");
  await ms(100);
  assert.equal(typed(conns[n]!), "hello there", "without control nothing is sent");
  await page.click("[data-a=whand]");
  await page.keyboard.type("!");
  await until(() => typed(conns[n]!) === "hello there!", "the next hand, on the same line");
  assert.equal(conns[n]!.messages.filter((m) => m["t"] === "control").length, 2, "each hand shows its own pass");
  assert.equal(conns.length, n + 1);
  assert.equal(conns[n]!.closed, false);
});

test("the news of the take-over comes before its answer, as from far away: the open line stays and waits for the pass", async () => {
  pass = "the-pass";
  answerAfter = 500;
  const n = conns.length;
  await page.evaluate(() => window.__bootLive({ id: "agt_sage", me: "usr_me" }));
  await until(() => conns.length === n + 1, "the watching socket");
  await page.click("[data-a=whand]");
  await page.waitForSelector("[data-a=whand].on");
  await page.keyboard.type("early");
  await until(() => typed(conns[n]!) === "early", "what was typed before the answer, on the first line");
  await ms(300);
  assert.equal(conns.length, n + 1, "no second line");
  assert.equal(conns[n]!.messages.filter((m) => m["t"] === "control").length, 1);
});

test("the news of the take-over comes and its answer is lost: the view opens again with the controls", async () => {
  pass = "the-pass";
  answerAfter = 200;
  answerLost = true;
  const n = conns.length;
  await page.evaluate(() => window.__bootLive({ id: "agt_sage", me: "usr_me" }));
  await until(() => conns.length === n + 1, "the watching socket");
  await page.click("[data-a=whand]");
  await until(() => conns.length === n + 2, "a line with the controls");
  await until(async () => {
    await page.locator(".w-live").focus();
    await page.keyboard.type("k");
    return typed(conns.at(-1)!).includes("k");
  }, "a letter on it");
});

test("a line that breaks after the pass comes back with the controls, and the pass is not sent a second time", async () => {
  pass = "the-pass";
  const n = conns.length;
  await page.evaluate(() => window.__bootLive({ id: "agt_sage", me: "usr_me" }));
  await until(() => conns.length === n + 1, "the watching socket");
  await page.click("[data-a=whand]");
  await until(() => conns[n]!.messages.some((m) => m["t"] === "control"), "the pass");
  conns[n]!.terminate();
  await until(() => conns.length >= n + 2, "the socket again", 6000);
  await until(async () => (await page.locator(".w-live-n").isHidden()) === true, "the line is open");
  await until(inThePage, "the keyboard in the page");
  await page.keyboard.type("ok");
  await until(() => typed(conns.at(-1)!) === "ok", "the letters");
  assert.ok(!conns.at(-1)!.messages.some((m) => m["t"] === "control"), "a pass opens once");
});

test("the page keeps the keyboard when the screen around it is drawn again", async () => {
  const n = conns.length;
  await page.evaluate(() => window.__bootLive({ id: "agt_sage", me: "usr_me" }));
  await until(() => conns.length === n + 1, "the watching socket");
  await page.click("[data-a=whand]");
  await until(() => conns.length === n + 2, "the controlling socket");
  await until(inThePage, "the keyboard in the page");
  sageTabs = 7;
  fire();
  await until(async () => /7 tabs/.test((await page.textContent(".w-tab.on .w-tt")) ?? ""), "the strip drawn again");
  sageTabs = 3;
  assert.equal(await inThePage(), true);
  await page.keyboard.type("ok");
  await until(() => typed(conns[n + 1]!) === "ok", "the letters");
});

test("given back between the news and its answer, the page takes no keys any more", async () => {
  answerAfter = 600;
  const n = conns.length;
  await page.evaluate(() => window.__bootLive({ id: "agt_sage", me: "usr_me" }));
  await until(() => conns.length === n + 1, "the watching socket");
  await page.click("[data-a=whand]");
  await page.waitForSelector("[data-a=whand].on");
  await page.click("[data-a=whand]");
  await page.waitForSelector("[data-a=whand]:not(.on)");
  const free = await page.evaluate(() => {
    const view = document.querySelector(".g-live")!.lastElementChild!;
    return view.dispatchEvent(new KeyboardEvent("keydown", { key: "x", bubbles: true, cancelable: true }));
  });
  assert.equal(free, true, "the key is not held back for the page");
  await ms(700); // the late answer
  assert.equal(takeoverBy, undefined, "nobody holds the browser");
});

test("in a Space without a license the panel says that, not to try again: for the browser, a new terminal and a terminal", async () => {
  unlicensed = "This Space has no Vyre license yet. An admin enters the code in Settings, under General.";
  const says = async (): Promise<string> => (await page.textContent(".w-cap")) ?? "";
  await page.evaluate(() => window.__bootLive({ id: "agt_sage", me: "usr_me" }));
  await page.click("[data-a=whand]");
  await until(async () => (await says()).includes("no Vyre license"), "the words for the browser");
  assert.equal(await page.getAttribute(".w-ct", "title"), unlicensed, "the whole sentence is there to read");
  const size = page.viewportSize()!;
  for (const width of [1440, 420]) {
    await page.setViewportSize({ width, height: 800 });
    const seen = await page.evaluate(() => {
      const [line, bar, main] = [".w-ct", ".w-cap", ".w-main"].map((s) => document.querySelector<HTMLElement>(s)!);
      const [l, b, m] = [line!, bar!, main!].map((e) => e.getBoundingClientRect());
      return { cut: line!.scrollWidth > line!.clientWidth, inBar: l!.top >= b!.top && l!.bottom <= b!.bottom, inPanel: b!.top >= m!.top && b!.bottom <= m!.bottom };
    });
    assert.deepEqual(seen, { cut: false, inBar: true, inPanel: true }, `nothing of it is cut off at ${width} wide`);
  }
  await page.setViewportSize(size);

  await page.evaluate(() => window.__bootLive({ id: "agt_sage", me: "usr_me" }));
  await page.click("[data-a=wplus]");
  await page.click("[data-a=wnewterm]");
  await until(async () => (await says()).includes("no Vyre license"), "the words for a new terminal");

  term = { terminalId: "trm_1", name: "build", host: "agent_computer", agentId: "agt_sage", state: "running", exitCode: null } as typeof term;
  await page.evaluate(() => window.__bootLive({ id: "agt_sage", me: "usr_me" }));
  await page.click(".w-tab >> nth=1");
  await page.click("[data-a=whand]");
  await until(async () => (await says()).includes("no Vyre license"), "the words for a terminal");
});

test("when control of the browser can not be had it says so, and what was typed goes nowhere, also after the next yes", async () => {
  refuseTake = true;
  takeAfter = 200;
  const n = conns.length;
  await page.evaluate(() => window.__bootLive({ id: "agt_sage", me: "usr_me" }));
  await until(() => conns.length === n + 1, "the watching socket");
  await page.click("[data-a=whand]");
  await page.keyboard.type("secret");
  await until(async () => /You could not take control\. Try again\./.test((await page.textContent(".w-cap")) ?? ""), "the words");
  refuseTake = false;
  await page.click("[data-a=whand]");
  await until(() => conns.length === n + 2, "the controlling socket");
  await page.keyboard.type("b");
  await until(() => typed(conns[n + 1]!).endsWith("b"), "the new letter");
  assert.equal(typed(conns[n + 1]!), "b");
});

test("a lost socket is opened again by the provider, on a new ticket", async () => {
  const before = conns.length;
  await page.evaluate(() => window.__bootLive({ id: "agt_sage", me: "usr_me" }));
  await until(() => conns.length === before + 1, "a socket");
  const first = conns[before]!;
  first.terminate();
  await until(() => conns.length >= before + 2, "the socket again", 6000);
  assert.notEqual(conns[before + 1]!.ticket, first.ticket, "every open is a new ticket");
});

test("after the hand on a terminal, what is typed goes to the terminal, also when the news comes late and when the agent opens a tab meanwhile", async () => {
  term = { terminalId: "trm_1", name: "check list", host: "agent_computer", agentId: "agt_sage", state: "running", exitCode: null };
  hearAfter = 400;
  calls.length = 0;
  await page.evaluate(() => window.__bootLive({ id: "agt_sage", me: "usr_me" }));
  await page.locator(".w-tab").nth(1).click();
  await page.waitForSelector(".g-term");
  assert.equal(await page.locator(".w-tab").nth(1).getAttribute("title"), "check list. Closes in 5 minutes", "a terminal tab says when it closes");
  await page.click("[data-a=whand]");
  await page.waitForSelector("[data-in=term]");
  await page.keyboard.type("who");
  assert.equal(await page.inputValue("[data-in=term]"), "who", "the first letters are in the terminal's line");

  // the agent opens a tab in its browser: the panel is painted again while the person types, with the cursor in the middle of the word
  await page.keyboard.press("ArrowLeft");
  sageTabs = 4;
  await page.evaluate(() => (document.querySelector<HTMLElement>("[data-in=term]")!.dataset["old"] = "1"));
  fire();
  await page.waitForSelector("[data-in=term]:not([data-old])");
  await page.keyboard.type("x");
  assert.equal(await page.inputValue("[data-in=term]"), "whxo", "the cursor stays where it was");

  await page.keyboard.press("Enter");
  await until(() => sent.length === 1, "the line in the terminal");
  assert.deepEqual(calls.find((c) => c.cap === "terminal.input")!.input, { terminalId: "trm_1", data: "whxo\r" });
  term = undefined;
});

/** The terminal in front, not taken yet. */
async function terminalInFront(): Promise<void> {
  term = { terminalId: "trm_1", name: "check list", host: "agent_computer", agentId: "agt_sage", state: "running", exitCode: null };
  sent.length = 0;
  await page.evaluate(() => window.__bootLive({ id: "agt_sage", me: "usr_me" }));
  await page.locator(".w-tab").nth(1).click();
  await page.waitForSelector(".g-term");
}

test("a command typed right after the hand waits for control and is sent whole, once; the next one too", async () => {
  hearAfter = 300;
  takeAfter = 400;
  await terminalInFront();
  await page.click("[data-a=whand]");
  await page.keyboard.type("whoami");
  await page.keyboard.press("Enter");
  await page.keyboard.type("ls -");
  assert.equal(term!.heldBy, undefined, "control is not there yet");
  assert.deepEqual(sent, []);
  assert.doesNotMatch((await page.textContent(".v2-work")) ?? "", /You have control/, "it does not say so before it is true");
  await page.waitForSelector("[data-a=whand].on");
  await page.keyboard.type("a");
  await page.keyboard.press("Enter");
  await until(() => sent.length === 2, "both lines");
  assert.deepEqual(sent, ["whoami\r", "ls -a\r"]);
  takeAfter = 0;
  term = undefined;
});

test("when control can not be had, nothing typed is sent, the line goes away and it says so; the hand works again", async () => {
  hearAfter = 0;
  takeAfter = 200;
  refuseTake = true;
  await terminalInFront();
  await page.click("[data-a=whand]");
  await page.keyboard.type("whoami");
  await page.keyboard.press("Enter");
  await until(async () => /You could not take control\. Try again\./.test((await page.textContent(".w-cap").catch(() => "")) ?? ""), "the words");
  assert.equal(await page.locator("[data-in=term]").count(), 0);
  assert.deepEqual(sent, []);
  assert.deepEqual(await page.evaluate(() => window.__log.length), 0, "the app is not told of control nobody has");
  refuseTake = false;
  await page.click("[data-a=whand]");
  await page.waitForSelector("[data-a=whand].on");
  takeAfter = 0;
  term = undefined;
});

const enter = async (line: string): Promise<void> => {
  await page.keyboard.type(line);
  await page.keyboard.press("Enter");
};

const output = async (): Promise<string> => (await page.textContent(".g-tout")) ?? "";

test("commands arrive in the order they were typed, before and after control, however long one takes", async () => {
  takeAfter = 200;
  slow.set("cd old\r", 300).set("cd new\r", 300);
  await terminalInFront();
  await page.click("[data-a=whand]");
  await enter("cd old");
  await enter("rm *");
  await until(() => sent.length === 2, "both lines");
  assert.deepEqual(sent, ["cd old\r", "rm *\r"]);
  await page.waitForSelector("[data-a=whand].on");
  reads = "$ cd old\n$ rm *\n$ "; // the screen has them now
  fire();
  await until(async () => /rm \*/.test(await output()), "the screen");
  await enter("cd new");
  assert.match(await output(), /\$ cd new/, "a far terminal answers later, the command shows at once");
  assert.equal(sent.length, 2, "before the Space has it");
  await enter("ls");
  await until(() => sent.length === 4, "the next two");
  assert.deepEqual(sent.slice(2), ["cd new\r", "ls\r"]);
  // under a line that asks for a password, what is typed is never shown, hidden prompt or not
  reads = "[sudo] password for sage:";
  fire();
  await until(async () => /password for sage/.test(await output()), "the question");
  slow.set("hunter2\r", 200);
  await enter("hunter2");
  assert.doesNotMatch(await output(), /hunter2/);
  await until(() => sent.length === 5, "sent all the same");
  reads = "$ ";
  takeAfter = 0;
  slow.clear();
  term = undefined;
});

test("when a command does not arrive, those waiting behind it are not sent and it says so; the next one typed goes out", async () => {
  slow.set("cd old\r", 300);
  lost.add("cd old\r");
  await terminalInFront();
  await page.click("[data-a=whand]");
  await page.waitForSelector("[data-a=whand].on");
  await enter("cd old");
  assert.match(await output(), /cd old/);
  await enter("rm *");
  await until(async () => !/cd old/.test(await output()), "a lost command is taken off the screen again");
  await until(async () => /2 commands may not have arrived\. Check before you go on\./.test((await page.textContent(".w-cap")) ?? ""), "the words");
  await enter("pwd");
  await until(() => sent.length > 0, "the next line");
  assert.deepEqual(sent, ["pwd\r"]);
  assert.match((await page.textContent(".w-cap")) ?? "", /You have control/);
  slow.clear();
  lost.clear();
  term = undefined;
});

const box = (): Promise<{ value: string; from: number | null; to: number | null }> =>
  page.evaluate(() => {
    const i = document.querySelector<HTMLInputElement>("[data-in=term]")!;
    return { value: i.value, from: i.selectionStart, to: i.selectionEnd };
  });
const warned = async (): Promise<boolean> => /A command may not have arrived\. Check before you go on\./.test((await page.textContent(".w-cap").catch(() => "")) ?? "");

test("the Space said yes to the hand: it says so without waiting for the news, and a command that is lost then is told and comes back", async () => {
  deaf = true;
  lost.add("make\r");
  await terminalInFront();
  await page.click("[data-a=whand]");
  await page.waitForSelector("[data-a=whand].on");
  assert.match((await page.textContent(".w-cap")) ?? "", /You have control/);
  await enter("make");
  await until(warned, "the words");
  assert.deepEqual(await box(), { value: "make", from: 0, to: 4 }, "the words are back, all selected");
  assert.deepEqual(sent, [], "it is not sent again by itself");
  sageTabs = 6; // the panel is painted again: the words stay selected, so the next key replaces them
  await page.evaluate(() => (document.querySelector<HTMLElement>("[data-in=term]")!.dataset["old"] = "1"));
  await page.evaluate(() => document.querySelector<HTMLElement>("[data-a=wplus]")!.click());
  await page.waitForSelector("[data-in=term]:not([data-old])");
  assert.deepEqual(await box(), { value: "make", from: 0, to: 4 });
  await page.evaluate(() => document.querySelector<HTMLElement>("[data-a=wplus]")!.click());
  await enter("pwd");
  await until(() => sent.length > 0, "the next line");
  assert.deepEqual(sent, ["pwd\r"]);
  assert.match((await page.textContent(".w-cap")) ?? "", /You have control/);
  await page.click("[data-a=whand]");
  await until(async () => (await page.locator("[data-a=whand].on").count()) === 0, "handed back");
  assert.equal(await page.locator("[data-in=term]").count(), 0, "the hand gives back, it does not take again");
});

test("a lost command never replaces what is being typed", async () => {
  slow.set("make\r", 300);
  lost.add("make\r");
  await terminalInFront();
  await page.click("[data-a=whand]");
  await page.waitForSelector("[data-a=whand].on");
  await enter("make");
  await page.keyboard.type("ls -");
  await until(warned, "the words");
  assert.deepEqual(await box(), { value: "ls -", from: 4, to: 4 });
});

const caption = async (): Promise<string> => (await page.textContent(".w-cap").catch(() => "")) ?? "";
const holdTerminal = async (): Promise<void> => {
  await terminalInFront();
  await page.click("[data-a=whand]");
  await page.waitForSelector("[data-a=whand].on");
};

test("two commands lost in one cut both come back, the first one first, and go out in that order however quickly Enter is pressed", async () => {
  slow.set("cd old\r", 200);
  lost.add("cd old\r").add("rm x\r");
  await holdTerminal();
  await enter("cd old");
  await enter("rm x");
  await until(async () => /2 commands may not have arrived\. Check before you go on\./.test(await caption()), "both are told");
  assert.deepEqual(await box(), { value: "cd old", from: 0, to: 6 });
  await page.keyboard.press("Enter"); // the line is still cut
  assert.equal((await box()).value, "rm x", "the next one waits in the line");
  await until(async () => (await box()).value === "cd old", "the first one is lost again, so it is first again");
  assert.deepEqual(sent, []);
  lost.clear();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await until(() => sent.length === 2, "both lines");
  assert.deepEqual(sent, ["cd old\r", "rm x\r"]);
  await until(async () => /You have control/.test(await caption()), "nothing is owed");
  assert.equal((await box()).value, "");
});

test("a second command typed over the first lost one, and lost too, does not take its place; one that arrives does", async () => {
  lost.add("cd old\r").add("rm x\r");
  await holdTerminal();
  await enter("cd old");
  await until(async () => (await box()).value === "cd old", "the first one is back");
  await enter("rm x");
  await until(async () => /2 commands may/.test(await caption()), "both are told");
  assert.equal((await box()).value, "cd old");
  await enter("pwd");
  await until(async () => sent.length === 1 && /You have control/.test(await caption()), "the new one");
  assert.deepEqual(sent, ["pwd\r"]);
  assert.equal((await box()).value, "", "the others do not come back behind it");
});

test("at a hidden prompt the letters are dots, are sent as typed and never come back; also while the line to the Space is away and in another tab", async () => {
  const screen = (rev: number, hidden: boolean): string => JSON.stringify({ t: "screen", rev, text: "Password: ", cols: 80, rows: 24, cursor: null, history: 0, hidden });
  const type = (): Promise<string> => page.evaluate(() => document.querySelector<HTMLInputElement>("[data-in=term]")!.type);
  lineOpen = true;
  const from = conns.length;
  const lines = (): WsServer["conns"] => conns.slice(from).filter((c) => c.messages[0]?.["t"] === "hello");
  try {
    await holdTerminal();
    await until(() => lines().length === 1, "the live line");
    assert.equal(await type(), "text");
    lines()[0]!.sendText(screen(1, true));
    await until(async () => (await type()) === "password", "dots");

    await enter(" pass one ");
    await until(() => sent.length === 1, "the password");
    assert.deepEqual(sent, [" pass one \r"], "the spaces belong to it");

    lost.add("hunter2\r");
    await enter("hunter2");
    await until(async () => /What you typed may not have arrived\. Check before you go on\./.test(await caption()), "the words");
    assert.equal((await box()).value, "");
    assert.doesNotMatch(await page.evaluate(() => document.body.innerHTML), /hunter2/);

    // the live line goes away and the ordinary read, which knows nothing of the prompt, answers
    await page.keyboard.type("hun");
    reads = "read while the line is away";
    lines()[0]!.terminate();
    await until(async () => /read while the line is away/.test((await page.textContent(".g-tout")) ?? ""), "the ordinary read");
    assert.equal(await type(), "password");

    // half a password, another tab and back
    await page.locator(".w-tab").first().click();
    await page.waitForSelector("[data-in=term]", { state: "detached" });
    await page.locator('.w-tab[data-id="trm_1"]').click();
    await page.waitForSelector("[data-in=term]");
    assert.deepEqual([await type(), (await box()).value], ["password", "hun"]);

    // the prompt goes away: the half password does not turn into letters; an empty line does
    const n = lines().length;
    await until(() => lines().length > n || lines().length > 1, "the line again");
    await page.click("[data-in=term]");
    lines().at(-1)!.sendText(screen(9, false));
    await until(async () => /Password: /.test((await page.textContent(".g-tout")) ?? ""), "the new screen");
    assert.deepEqual([await type(), (await box()).value], ["password", "hun"]);
    for (let i = 0; i < 3; i++) await page.keyboard.press("Backspace");
    assert.equal(await type(), "text");
  } finally {
    reads = "$ ";
    lineOpen = false;
  }
});

test("half a command waits when control is given back and taken again; half a password does not", async () => {
  lineOpen = true;
  const from = conns.length;
  const lines = (): WsServer["conns"] => conns.slice(from).filter((c) => c.messages[0]?.["t"] === "hello");
  const type = (): Promise<string> => page.evaluate(() => document.querySelector<HTMLInputElement>("[data-in=term]")!.type);
  const backAndAgain = async (): Promise<void> => {
    await page.click("[data-a=whand]");
    await page.waitForSelector("[data-in=term]", { state: "detached" });
    await until(() => term!.heldBy === undefined, "given back");
    await page.click("[data-a=whand]");
    await page.waitForSelector("[data-in=term]");
  };
  try {
    await holdTerminal();
    await until(() => lines().length === 1, "the live line");
    await page.click("[data-in=term]");
    await page.keyboard.type("half");
    await backAndAgain();
    assert.equal((await box()).value, "half");
    await page.fill("[data-in=term]", "");
    lines().at(-1)!.sendText(JSON.stringify({ t: "screen", rev: 1, text: "Password: ", cols: 80, rows: 24, cursor: null, history: 0, hidden: true }));
    await until(async () => (await type()) === "password", "dots");
    await page.click("[data-in=term]");
    await page.keyboard.type("hun");
    await backAndAgain();
    assert.equal((await box()).value, "");
    assert.deepEqual(sent, []);
  } finally {
    lineOpen = false;
  }
});

test("what is typed for one terminal stays with it, and so does a command that was lost", async () => {
  slow.set("make\r", 300);
  lost.add("make\r");
  await terminalInFront();
  other = { ...term!, terminalId: "trm_other", name: "other", heldBy: "usr_me" };
  fire();
  const tab = (id: string): string => `.w-tab[data-id="${id}"]`;
  await page.waitForSelector(tab("trm_other"));
  const first = term!.terminalId;
  await page.click("[data-a=whand]");
  await page.waitForSelector("[data-a=whand].on");
  await enter("make");
  await page.click(tab("trm_other"));
  await page.waitForSelector("[data-in=term]");
  assert.equal((await box()).value, "");
  await page.click("[data-in=term]");
  await page.keyboard.type("ls");
  await ms(400);
  assert.equal((await box()).value, "ls", "the lost command does not land in the other terminal");
  await page.click(tab(first));
  await until(async () => (await box()).value === "make", "the lost command, where it was typed");
  assert.equal(await warned(), true);
  await page.click(tab("trm_other"));
  await until(async () => (await box()).value === "ls", "what was typed for the other one");
});

test("while one terminal waits for control, the hand on another one works; what is half typed stays with its own terminal", async () => {
  const answer = holdTake();
  other = { terminalId: "trm_2", name: "second", host: "agent_computer", agentId: "agt_sage", state: "running", exitCode: null };
  await terminalInFront();
  await page.click("[data-a=whand]");
  await page.keyboard.type("rm");
  await page.locator(".w-tab").nth(2).click();
  await page.click("[data-a=whand]");
  await page.waitForSelector("[data-a=whand].on");
  assert.equal(term!.heldBy, undefined, "the first one still waits");
  assert.equal(await page.inputValue("[data-in=term]"), "", "the other terminal does not get its letters");
  await page.locator(".w-tab").nth(1).click();
  assert.equal(await page.inputValue("[data-in=term]"), "rm", "the first still has its line, and what was typed on it");
  answer();
  await page.waitForSelector("[data-a=whand].on");
  term = undefined;
});

/** The first terminal waits for control with a command and half of the next; then the second one is taken and given back. */
async function givenBackWhileWaiting(): Promise<() => void> {
  const answer = holdTake();
  other = { terminalId: "trm_2", name: "second", host: "agent_computer", agentId: "agt_sage", state: "running", exitCode: null };
  await terminalInFront();
  await page.click("[data-a=whand]");
  await enter("early one");
  await page.keyboard.type("half");
  await page.locator(".w-tab").nth(2).click();
  await page.click("[data-a=whand]");
  await page.waitForSelector("[data-a=whand].on");
  await page.click("[data-a=whand]");
  await page.waitForSelector("[data-a=whand]:not(.on)");
  assert.equal(term!.heldBy, undefined, "the first one still waits");
  return answer;
}
const backs = (from: number): unknown[] => calls.slice(from).filter((c) => c.cap === "terminal.give_back").map((c) => (c.input as { terminalId: string }).terminalId);

test("giving back also ends the wait for another terminal: a late yes is handed back, nothing is sent, and the half line stays", async () => {
  const from = calls.length;
  (await givenBackWhileWaiting())();
  await until(() => backs(from).includes("trm_1"), "the late yes is handed back");
  await until(() => term!.heldBy === undefined, "nobody holds it");
  assert.deepEqual(sent, []);
  await page.locator(".w-tab").nth(1).click();
  await page.waitForSelector("[data-a=whand]:not(.on)");
  await page.click("[data-a=whand]");
  await page.waitForSelector("[data-in=term]");
  assert.equal(await page.inputValue("[data-in=term]"), "half");
  assert.deepEqual(sent, []);
});

test("a late yes hands back only its own terminal, not one taken again meanwhile", async () => {
  const from = calls.length;
  const answer = await givenBackWhileWaiting();
  await page.click("[data-a=whand]");
  await page.waitForSelector("[data-a=whand].on");
  answer();
  await until(() => backs(from).includes("trm_1"), "the late yes is handed back");
  await until(() => term!.heldBy === undefined, "nobody holds the first");
  await ms(100);
  assert.deepEqual(backs(from), ["trm_2", "trm_1"]);
  assert.equal(other!.heldBy, "usr_me");
});

test("a terminal asked for again after giving back is kept when the first yes comes late, and what is typed then is sent once", async () => {
  const from = calls.length;
  const answer = await givenBackWhileWaiting();
  await page.locator(".w-tab").nth(1).click();
  await page.click("[data-a=whand]");
  const asked = (): number => calls.slice(from).filter((c) => c.cap === "terminal.take_over" && (c.input as { terminalId: string }).terminalId === "trm_1").length;
  await until(() => asked() === 2, "asked for a second time while the first yes is still out");
  answer();
  await page.waitForSelector("[data-in=term]");
  await page.fill("[data-in=term]", "ls");
  await page.press("[data-in=term]", "Enter");
  await until(() => sent.length > 0, "the new command");
  assert.deepEqual(sent, ["ls\r"]);
  assert.equal(term!.heldBy, "usr_me");
  assert.equal(backs(from).includes("trm_1"), false, "the old yes does not take the new one away");
});

test("when the line goes away under the hands, letters do nothing on the page; keys with Ctrl still do", async () => {
  await terminalInFront();
  await page.click("[data-a=whand]");
  await page.waitForSelector("[data-a=whand].on");
  await page.evaluate(() => {
    const w = window as unknown as { __keys: string[]; __onKey: (e: KeyboardEvent) => void };
    w.__keys = [];
    w.__onKey = (e) => void w.__keys.push(e.key);
    document.addEventListener("keydown", w.__onKey);
  });
  term!.heldBy = "usr_noah"; // an admin took it
  fire();
  await page.waitForSelector("[data-in=term]", { state: "detached" });
  await page.keyboard.type("w");
  await page.evaluate(() => document.querySelector(".g-term")!.setAttribute("data-before", "1"));
  sageTabs += 1; // and the panel is painted once more: the terminal is a new one, the hands are still there
  fire();
  await page.waitForSelector(".g-term[data-before]", { state: "detached" });
  await page.keyboard.type("w");
  await page.keyboard.press("Control+k");
  const keys = await page.evaluate(() => {
    const w = window as unknown as { __keys: string[]; __onKey: (e: KeyboardEvent) => void };
    document.removeEventListener("keydown", w.__onKey);
    return w.__keys;
  });
  assert.deepEqual(keys, ["Control", "k"]);
  term = undefined;
});

test("a terminal somebody else opened has no hand, and pressing in it asks for nothing", async () => {
  await terminalInFront();
  await page.waitForSelector("[data-a=whand]");
  term!.elsewhere = true;
  fire();
  await page.waitForSelector("[data-a=whand]", { state: "detached" });
  const before = calls.length;
  await page.click(".g-term");
  await page.locator(".w-tab").nth(0).click();
  await page.waitForSelector("[data-a=whand]");
  assert.deepEqual(calls.slice(before).filter((c) => c.cap === "terminal.take_over"), []);
  term = undefined;
});

test("a terminal someone else holds says so", async () => {
  await terminalInFront();
  term!.heldBy = "usr_noah";
  refuseTake = true;
  await page.click("[data-a=whand]");
  await until(async () => /Someone else is using this terminal\./.test((await page.textContent(".w-cap").catch(() => "")) ?? ""), "the words");
  refuseTake = false;
  term = undefined;
});

test("a slow command does not pull the cursor back: who goes on writing in the chat stays there; who stays in the terminal keeps the cursor", async () => {
  slow.set("make\r", 400);
  await terminalInFront();
  await page.click("[data-a=whand]");
  await page.waitForSelector("[data-a=whand].on");
  await enter("make");
  await page.evaluate(() => {
    const chat = document.createElement("input");
    chat.id = "chat";
    document.body.prepend(chat);
    chat.focus();
  });
  await page.keyboard.type("he");
  await until(() => sent.length === 1, "the slow line");
  sageTabs = 5; // the panel is painted again as well
  await page.evaluate(() => (document.querySelector<HTMLElement>("[data-in=term]")!.dataset["old"] = "1"));
  fire();
  await page.waitForSelector("[data-in=term]:not([data-old])");
  await page.keyboard.type("llo");
  assert.equal(await page.inputValue("#chat"), "hello");
  assert.equal(await page.inputValue("[data-in=term]"), "");

  await page.click("[data-in=term]");
  await enter("make");
  await until(() => sent.length === 2, "the slow line again");
  await page.keyboard.type("ls");
  assert.equal(await page.inputValue("[data-in=term]"), "ls");
  await page.evaluate(() => document.getElementById("chat")!.remove());
  slow.clear();
  term = undefined;
});

test("a terminal's new lines appear by themselves, with no other change in the Space; a gap asks for the whole screen; when the line drops, the read answers and the line comes back", async () => {
  const meta = { cols: 80, rows: 24, cursor: null, history: 0, hidden: false };
  const shows = (what: RegExp) => async (): Promise<boolean> => what.test((await page.textContent(".g-tout")) ?? "");
  const readsAsked = (): number => calls.filter((c) => c.cap === "terminal.read").length;
  lineOpen = true;
  const from = conns.length;
  await terminalInFront();
  // the browser's picture has a socket of its own: the terminal's is the one that says hello
  const lines = (): WsServer["conns"] => conns.slice(from).filter((c) => c.messages[0]?.["t"] === "hello");
  await until(() => lines().length === 1, "the first message");
  const one = lines()[0]!;
  assert.equal(one.messages[0]!["t"], "hello");
  assert.match(String(one.messages[0]!["ticket"]), /^one-use-/);
  assert.equal(one.ticket, "", "no ticket in the address");

  one.sendText(JSON.stringify({ t: "screen", rev: 7, text: "$ make\n\u001b[32mstep 1\u001b[0m\n", ...meta }));
  await until(shows(/step 1/), "the first screen");
  const asked = readsAsked();
  // nothing else changes in the Space: only the line speaks
  one.sendText(JSON.stringify({ t: "diff", rev: 8, base: 7, top: 0, at: 2, drop: 0, ins: ["step 2 <b>bold</b>"], ...meta }));
  await until(shows(/step 1.*step 2 <b>bold<\/b>/), "the next line, as plain text");
  assert.equal(readsAsked(), asked, "nothing was read again");

  // a change that does not follow is never drawn
  one.sendText(JSON.stringify({ t: "diff", rev: 11, base: 10, top: 0, at: 0, drop: 0, ins: ["out of order"], ...meta }));
  await until(() => one.messages.some((m) => m["t"] === "resync"), "the ask for the whole screen");
  assert.equal(await shows(/out of order/)(), false);

  reads = "$ make\nread while the line is away";
  one.terminate();
  await until(shows(/read while the line is away/), "the ordinary read");
  await until(() => lines().length === 2, "the line again");
  lines()[1]!.sendText(JSON.stringify({ t: "screen", rev: 20, text: "$ make\nall done", ...meta }));
  await until(shows(/all done/), "the screen after the line came back");
  reads = "$ ";
  lineOpen = false;
  term = undefined;
});

test("opened again, the panel shows the last screen at once, before the Space has answered; control is not assumed", async () => {
  term = { terminalId: "trm_1", name: "check list", host: "agent_computer", agentId: "agt_sage", state: "running", exitCode: null };
  reads = "seen before\n";
  const open = async (): Promise<void> => {
    await page.evaluate(() => window.__bootLive({ id: "agt_sage", me: "usr_me" }));
  };
  await open();
  await page.locator(".w-tab", { hasText: "check list" }).click();
  await until(async () => ((await page.textContent(".g-tout")) ?? "").includes("seen before"), "the terminal");
  // the Space now takes a long time: nothing it says can be what is drawn
  stall = 3000;
  await open();
  await page.locator(".w-tab", { hasText: "check list" }).click({ timeout: 500 });
  assert.match((await page.textContent(".g-tout", { timeout: 500 })) ?? "", /seen before/);
  assert.equal(await page.locator("[data-a=whand].on").count(), 0);
  stall = 0;
});

/** The terminal in front and under control, with the cursor in its line. */
async function typing(): Promise<void> {
  await terminalInFront();
  await page.click("[data-a=whand]");
  await page.waitForSelector("[data-a=whand].on");
  await page.waitForSelector("[data-in=term]:focus");
}
const inLine = (): Promise<string> => page.inputValue("[data-in=term]");

test("Ctrl+C reaches the terminal, throws away what stood in the line, and does not wait for a next Enter", async () => {
  await typing();
  await page.keyboard.type("sleep 60");
  await page.keyboard.press("Enter");
  await page.keyboard.type("half");
  await page.keyboard.press("Control+c");
  await until(() => sent.length === 2, "the command and Ctrl+C");
  assert.deepEqual(sent, ["sleep 60\r", "\x03"]);
  assert.equal(await inLine(), "");
});

test("Ctrl+C goes also when the command before it was lost", async () => {
  await typing();
  lost.add("one\r");
  slow.set("one\r", 150);
  await page.keyboard.type("one");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Control+c");
  await until(() => sent.length === 1, "Ctrl+C");
  assert.deepEqual(sent, ["\x03"]);
  // the lost command is back in the line; Ctrl+C there throws it away
  await until(async () => (await inLine()) === "one", "the lost command");
  await page.keyboard.press("Control+c");
  await until(() => sent.length === 2, "Ctrl+C again");
  assert.equal(await inLine(), "");
  assert.doesNotMatch((await page.textContent(".w-cap")) ?? "", /not/i);
});

test("Tab and arrow up go to the terminal with what stands in the line, and the cursor stays there", async () => {
  await typing();
  await page.keyboard.type("ls /et");
  await page.keyboard.press("Tab");
  await until(() => sent.length === 1, "Tab");
  assert.ok(await page.evaluate(() => document.activeElement?.matches("[data-in=term]")), "Tab does not jump to a button");
  await page.keyboard.type(" -a");
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Enter");
  await until(() => sent.length === 4, "all of it");
  assert.deepEqual(sent, ["ls /et\t", " -a\r", "\x1b[A", "\r"]);
});

test("the keys that move and delete work in the line while something stands there, and in the terminal when it is empty", async () => {
  await typing();
  await page.keyboard.type("ab");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Backspace");
  assert.equal(await inLine(), "b");
  await page.keyboard.press("Delete");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("ArrowLeft");
  await until(() => sent.length === 2, "both keys");
  assert.deepEqual(sent, ["\x7f", "\x1b[D"]);
});

test("a key that is lost is not told as a lost command, and a command with a key that is lost comes back", async () => {
  await typing();
  lost.add("\x1b[A").add("ls /et\t");
  await page.keyboard.press("ArrowUp");
  await until(() => calls.some((c) => (c.input as { data?: string }).data === "\x1b[A"), "the arrow");
  await page.keyboard.type("ls /et");
  await page.keyboard.press("Tab");
  await until(async () => (await inLine()) === "ls /et", "the words again");
  assert.deepEqual(sent, []);
});

test("Shift+Tab leaves the terminal", async () => {
  await typing();
  await page.keyboard.press("Shift+Tab");
  assert.ok(!(await page.evaluate(() => document.activeElement?.matches("[data-in=term]"))), "Shift+Tab is the way out");
  assert.deepEqual(sent, []);
});

test("the chat button in the panel of an agent opens the chat with that agent, not a project", async () => {
  takeoverBy = undefined;
  await page.evaluate(() => window.__bootLive({ id: "agt_sage", me: "usr_me" }));
  await page.locator("[data-a=wchat]").click();
  const log = await page.evaluate(() => window.__log.map((l) => JSON.stringify(l.value)));
  assert.equal(log.at(-1), '{"kind":"agent","id":"agt_sage"}');
});
