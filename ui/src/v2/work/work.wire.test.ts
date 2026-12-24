// Work on live data, end to end in headless Chromium: the surface mounted on live.ts's capabilities, a fake Space behind the capability client, and a real WebSocket serving the browser's frames.
// What it proves: the real page area is the live picture (frames paint on a canvas), a press takes control and opens the view again on a new ticket, a press and a key under control reach the page
// as browserd wants them (move, down, up, type), and handing back closes the controlling view. The Space is fake; nothing here reaches a real browser.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Browser, Page } from "playwright-core";
import { buildPage } from "./tests/page.ts";
import { startWsServer } from "./tests/ws-server.ts";
import type { WsServer } from "./tests/ws-server.ts";

const ms = (n: number): Promise<void> => new Promise((r) => setTimeout(r, n));
async function until(f: () => boolean | Promise<boolean>, what: string, limit = 4000): Promise<void> {
  for (let i = 0; i < limit / 25; i++) {
    if (await f()) return;
    await ms(25);
  }
  assert.fail(`timed out waiting for ${what} (sockets so far: ${conns.length}, calls: ${calls.map((c) => c.cap).join(",")})`);
}
function chromePath(fallback: string): string {
  if (process.env["CHROME_BIN"]) return process.env["CHROME_BIN"];
  const root = join(process.env["PLAYWRIGHT_BROWSERS_PATH"] || join(homedir(), ".cache", "ms-playwright"));
  try {
    for (const d of readdirSync(root).filter((x) => x.startsWith("chromium_headless_shell"))) {
      const exe = join(root, d, "chrome-headless-shell-linux64", "chrome-headless-shell");
      if (existsSync(exe)) return exe;
    }
  } catch {
    return fallback;
  }
  return fallback;
}

let browser: Browser;
let page: Page;
let ws: WsServer;
let conns: WsServer["conns"] = [];
const calls: Array<{ cap: string; input: unknown }> = [];
let takeoverBy: string | undefined;
let port = 0;
/** The one terminal of the Space, when a test opens one; the surface hears of a take-over only `hearAfter` ms later, as in the real app. */
let term: { terminalId: string; name: string; host: string; agentId: string; state: string; exitCode: null; heldBy?: string } | undefined;
let hearAfter = 0;
/** How long the Space takes to answer a take-over, and whether it refuses it. */
let takeAfter = 0;
let refuseTake = false;
/** The lines the terminal took: only from the one who holds it. */
const sent: string[] = [];
/** What happens to one line on its way: it takes long, or it never arrives. */
const slow = new Map<string, number>();
const lost = new Set<string>();
let sageTabs = 3;
const fire = (after = 0): void => void setTimeout(() => void page.evaluate(() => window.__fire?.()), after);
let tickets = 0;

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
    switch (cap) {
      case "computers.browser.profiles":
        return { profiles: [{ agentId: "agt_sage", running: true, tabs: sageTabs, busy: !takeoverBy, viewers: 1, state: "running", line: "Sage is checking 94 new emails, 61 done", access: "owner", ...(takeoverBy ? { takeoverBy } : {}) }], maxRunning: 4 };
      case "agents.get":
        return { agent: { agentId: "agt_sage", name: "Sage" } };
      case "terminal.list":
        return { terminals: term ? [term] : [] };
      case "terminal.read":
        return { text: "$ " };
      case "terminal.get":
        return { terminal: term };
      case "terminal.take_over":
        await ms(takeAfter);
        if (refuseTake) throw new Error("held by someone else");
        term!.heldBy = "usr_me";
        fire(hearAfter);
        return { terminal: term };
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
        takeoverBy = "usr_me";
        setTimeout(() => void page.evaluate(() => window.__fire?.()), 0);
        return { profile: {} };
      case "computers.browser.give_back":
        takeoverBy = undefined;
        setTimeout(() => void page.evaluate(() => window.__fire?.()), 0);
        return { profile: {} };
      default:
        throw new Error("no " + cap);
    }
  });
  await page.goto(`http://127.0.0.1:${port}/`);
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

test("the page area is the live picture; a press takes control and opens the view again; presses and keys reach the page; giving back closes it", async () => {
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

  // under control: a press is move, down, up in the page's own units; a key is text
  const box = (await page.locator(".w-live").boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await until(() => conns[1]!.messages.some((m) => m["t"] === "up"), "the press");
  const press = conns[1]!.messages.filter((m) => ["move", "down", "up"].includes(String(m["t"])));
  assert.equal(press.length, 3);
  assert.equal(press[0]!["t"], "move");
  assert.ok(Math.abs(Number(press[0]!["x"]) - 640) <= 2 && Math.abs(Number(press[0]!["y"]) - 400) <= 2, `the middle of the page is the middle of the frame: ${JSON.stringify(press[0])}`);
  assert.equal(press[1]!["n"], 1, "browserd numbers the left button 1");
  await page.keyboard.type("a");
  await until(() => conns[1]!.messages.some((m) => m["t"] === "type"), "the key");
  assert.deepEqual(conns[1]!.messages.find((m) => m["t"] === "type")!["text"], "a");
  assert.ok(conns[1]!.messages.every((m, i, a) => i === 0 || Number(m["seq"]) > Number(a[i - 1]!["seq"])), "messages are numbered in order");

  // the person's own pointer replaces the agent's
  assert.ok(await page.evaluate(() => getComputedStyle(document.querySelector("[data-ptr]")!).display === "none"));

  // giving back
  await page.click("[data-a=whand]");
  await until(() => calls.some((c) => c.cap === "computers.browser.give_back"), "give_back");
  await until(() => conns.length === 3, "the watching socket again");
  assert.equal(conns[1]!.closed, true);
  assert.deepEqual(await page.evaluate(() => window.__log.map((l) => (l.value as { type?: string }).type)), ["control", "giveback"]);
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
  await enter("cd new");
  await enter("ls");
  await until(() => sent.length === 4, "the next two");
  assert.deepEqual(sent.slice(2), ["cd new\r", "ls\r"]);
  takeAfter = 0;
  slow.clear();
  term = undefined;
});

test("when a command does not arrive, those waiting behind it are not sent and it says so; the next one typed goes out", async () => {
  slow.set("cd old\r", 300);
  lost.add("cd old\r");
  await terminalInFront();
  await page.click("[data-a=whand]");
  await enter("cd old");
  await enter("rm *");
  await until(async () => /A command may not have arrived\. Check before you go on\./.test((await page.textContent(".w-cap")) ?? ""), "the words");
  await enter("pwd");
  await until(() => sent.length > 0, "the next line");
  assert.deepEqual(sent, ["pwd\r"]);
  assert.match((await page.textContent(".w-cap")) ?? "", /You have control/);
  slow.clear();
  lost.clear();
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
