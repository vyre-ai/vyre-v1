// The live view works like a browser on the desk: the app's view in a real WebKit on a 2x screen, the real view server and input, and a real Chromium page that records what reached it.
import test from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import { createRequire } from "node:module";
import * as esbuild from "esbuild";
import { createCdpInput, createScreencastHub, startViewServer } from "../images/space-browser/browserd/view.ts";
import type { HubBrowser } from "../images/space-browser/browserd/view.ts";

const need = createRequire(import.meta.url);
const js = (await esbuild.build({ stdin: { contents: `export { createLiveView } from "./liveview.ts";`, resolveDir: new URL("../ui/src/v2/work/", import.meta.url).pathname, loader: "ts" }, bundle: true, write: false, format: "iife", globalName: "Live", loader: { ".css": "empty" }, logLevel: "error" })).outputFiles[0]!.text;

const PAGE = `<!doctype html><style>body{margin:0;font:20px/1.5 sans-serif}div,input,a,p{position:absolute;margin:0}</style>
<input type="checkbox" id="c" style="left:100px;top:100px;width:30px;height:30px">
<a id="a" href="#there" style="left:300px;top:100px;width:120px">A link here</a>
<input type="password" id="p" style="left:100px;top:200px;width:300px;height:30px">
<input type="text" id="t" style="left:600px;top:200px;width:300px;height:30px">
<p id="s" style="left:100px;top:300px;width:800px;white-space:nowrap">Select this sentence please.</p>
<div id="r" style="left:100px;top:400px;width:200px;height:60px;background:#eee">menu</div>
<div style="left:0;top:3000px;width:10px;height:10px"></div>
<script>window.seen=[];const r=document.getElementById("r");r.oncontextmenu=(e)=>{e.preventDefault();seen.push("menu")};
document.getElementById("t").addEventListener("keydown",(e)=>seen.push("key "+e.key));
document.getElementById("s").ondblclick=()=>seen.push("double")</script>`;

const freePort = (): Promise<number> => new Promise((done) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address() as net.AddressInfo; s.close(() => done(port)); }); });

test("press, hold, double-click, right-click, drag, copy, type, scroll and the pointer's shape all reach the page", async (t) => {
  const { chromium, webkit } = need("playwright-core") as typeof import("playwright-core");
  const chrome = await chromium.launch();
  const app = await webkit.launch();
  t.after(async () => {
    await app.close();
    await chrome.close();
  });
  const target = await (await chrome.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  await target.setContent(PAGE);
  let lines = 0;
  const line = async () => {
    const s = await target.context().newCDPSession(target);
    return { send: (m: string, p?: object) => s.send(m as never, p as never), on: (e: string, f: (p: never) => void) => void s.on(e as never, f as never), close: () => void s.detach().catch(() => undefined) } as never; // standard-ok: the page may be gone when the test closes
  };
  const browser: HubBrowser = { tabs: async () => [{ id: "one", url: target.url(), title: "" }], attach: line };
  const hub = createScreencastHub({ chrome: () => browser, wake: async () => undefined, lingerMs: 0 });
  hub.setScreen = async () => undefined; // the panel would resize the page to itself: kept at 1280 by 800 so a place is simply halved
  const input = createCdpInput(async () => {
    lines++;
    return line();
  }, () => hub.target?.() ?? null);
  const events: Record<string, unknown>[] = [];
  const port = await freePort();
  const views = startViewServer({ port, encoder: null, address: () => "127.0.0.1", viewOf: () => ({ hub, input, takenOver: () => true, tab: async () => undefined, onInput: (e) => events.push(e) }) });
  t.after(() => views.close());

  const page = await (await app.newContext({ viewport: { width: 700, height: 500 }, deviceScaleFactor: 2 })).newPage();
  await page.setContent(`<!doctype html><style>body{margin:0}.w-live{position:relative;width:640px;height:400px}canvas{width:100%;height:100%}</style><div id="root"></div>`);
  await page.addScriptTag({ content: js });
  await page.evaluate(`
    window.view = Live.createLiveView({ control: true, stream: (_c, on) => {
      const ws = new WebSocket(${JSON.stringify(views.url(views.mint("p"), "ws"))});
      ws.binaryType = "arraybuffer";
      ws.onopen = () => on.state("open"); ws.onmessage = (e) => on.frame(typeof e.data === "string" ? JSON.parse(e.data) : e.data);
      return { send: (m) => ws.send(JSON.stringify(m)), close: () => ws.close() };
    } });
    document.getElementById("root").append(window.view.el);
  `);
  await page.waitForFunction("window.view.el.querySelector('canvas').width === 1280", undefined, { timeout: 10000 });
  /** A place on the page is at half of it in the view. */
  const move = (x: number, y: number, steps = 1) => page.mouse.move(x / 2, y / 2, { steps });
  const there = (js: string) => target.waitForFunction(js, undefined, { timeout: 5000 }).catch(() => assert.fail(`the page never saw: ${js}`));
  const shape = (c: string) => page.waitForFunction(`window.view.el.style.cursor === ${JSON.stringify(c)}`, undefined, { timeout: 5000 });

  await move(360, 110);
  await shape("pointer");
  await move(200, 215);
  await shape("text");

  await move(115, 115);
  await page.mouse.down();
  await page.evaluate(`document.getElementById("root").append(window.view.el)`); // the panel draws itself again while the button is down
  await page.waitForTimeout(100);
  await page.mouse.up();
  await there("document.getElementById('c').checked");

  await move(130, 315);
  await page.mouse.down();
  await page.mouse.up();
  await page.mouse.down({ clickCount: 2 });
  await page.mouse.up({ clickCount: 2 });
  await there("seen.includes('double') && String(getSelection()).trim() === 'Select'");

  await move(100, 315);

  await move(900, 600);
  await page.mouse.down();
  await page.mouse.up();
  await there("String(getSelection()) === ''");
  await move(100, 315);
  await page.mouse.down();
  await move(700, 315, 8);
  await page.mouse.up();
  await there("String(getSelection()) === 'Select this sentence please.'");
  await page.evaluate("Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { write: async (items) => { window.copied = await (await items[0].getType('text/plain')).text(); }, writeText: async (t) => { window.copied = t; } } }); window.ClipboardItem = class { constructor(d) { this.d = d; } async getType(t) { return this.d[t]; } }");
  await page.keyboard.press("Meta+c");
  await page.waitForFunction("window.copied === 'Select this sentence please.'", undefined, { timeout: 5000 });

  await move(200, 430);
  await page.mouse.down({ button: "right" });
  await page.mouse.up({ button: "right" });
  await there("seen.includes('menu')");

  await move(200, 215);
  await page.mouse.down();
  await page.mouse.up();
  await page.keyboard.type("s3cret Pw");
  await there("document.getElementById('p').value === 's3cret Pw'");
  await page.keyboard.press("Meta+a");
  await page.keyboard.press("Backspace");
  await there("document.getElementById('p').value === ''");

  await move(700, 215);
  await page.mouse.down();
  await page.mouse.up();
  await page.keyboard.type("ab");
  await there("document.getElementById('t').value === 'ab' && seen.includes('key a') && seen.includes('key b')");

  await move(600, 500);
  await page.mouse.wheel(0, 600);
  await there("scrollY > 300");

  assert.equal(lines, 1, "one line to the tab for all of it");
  assert.ok(!events.some((e) => JSON.stringify(e).includes("s3cret")), "what was typed is not written down");
});
