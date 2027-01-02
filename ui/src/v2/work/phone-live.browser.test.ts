// The live page on a phone, in a real Chromium with a touch screen: it says its size once the controls are held, a dragged finger scrolls and presses nothing, and typed letters reach the page.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import * as esbuild from "esbuild";

const need = createRequire(import.meta.url);
const js = (await esbuild.build({ stdin: { contents: `export { createLiveView } from "./liveview.ts";`, resolveDir: import.meta.dirname, loader: "ts" }, bundle: true, write: false, format: "iife", globalName: "Live", loader: { ".css": "empty" }, logLevel: "error" })).outputFiles[0]!.text;

type Sent = Record<string, unknown>;

async function start(t: import("node:test").TestContext, phone: boolean, control: boolean, width = 1200) {
  const { chromium } = need("playwright-core") as typeof import("playwright-core");
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext(phone ? { hasTouch: true, isMobile: true, viewport: { width: 390, height: 760 } } : { viewport: { width, height: 800 } });
  const page = await context.newPage();
  await page.setContent(`<!doctype html><meta name="viewport" content="width=device-width"><style>body{margin:0}.w-live{position:relative;width:100vw;height:600px}.w-live[data-ctl]{touch-action:none}canvas{width:100%;height:100%}</style><div id="root"></div>`);
  await page.addScriptTag({ content: js });
  await page.evaluate(`
    window.sent = [];
    window.view = Live.createLiveView({ control: ${control}, stream: (_c, on) => { window.line = on; setTimeout(() => on.state("open"), 0); return { send: (m) => window.sent.push(m), close() {} }; } });
    document.getElementById("root").append(window.view.el);
  `);
  await page.waitForFunction("window.line !== undefined");
  await page.evaluate("new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))");
  const sent = async (): Promise<Sent[]> => ((await page.evaluate("window.sent")) as Sent[]).map(({ seq: _seq, ...m }) => m);
  const clear = () => page.evaluate("window.sent.length = 0");
  /** A real finger: pressed, moved in steps, held still and lifted. Without the pause the browser reads a flick, and eats the next tap to stop it. */
  const drag = async (from: [number, number], to: [number, number]) => {
    const cdp = await context.newCDPSession(page);
    let time = Date.now() / 1000;
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", at?: [number, number]) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: at ? [{ x: at[0], y: at[1] }] : [], timestamp: (time += 0.02) });
    await touch("touchStart", from);
    for (let i = 1; i <= 5; i++) await touch("touchMove", [from[0] + ((to[0] - from[0]) * i) / 5, from[1] + ((to[1] - from[1]) * i) / 5]);
    time += 1;
    await touch("touchMove", to);
    await touch("touchEnd");
    await page.evaluate("new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))");
  };
  return { page, sent, clear, drag };
}

test("whoever holds the controls says the size: a phone as a phone, a computer the shape of its panel; one that only watches gives its shape and no sharpness", async (t) => {
  const held = await start(t, true, true);
  assert.deepEqual((await held.sent()).filter((m) => m["t"] === "screen"), [{ t: "screen", width: 390, height: 600 }]);
  const watching = await start(t, true, false);
  assert.deepEqual((await watching.sent()).filter((m) => m["t"] === "screen"), []);
  assert.deepEqual((await watching.sent()).filter((m) => m["t"] === "shape"), [{ t: "shape", width: 900, height: 1385, desk: true }], "a phone that only watches keeps the wide page, as tall as its box");
  const looking = await start(t, false, false);
  const [shape] = (await looking.sent()).filter((m) => m["t"] === "shape");
  assert.deepEqual(Object.keys(shape ?? {}).sort(), ["desk", "height", "t", "width"]);
  assert.deepEqual((await looking.sent()).filter((m) => m["t"] === "screen"), []);
  const computer = await start(t, false, true);
  const [wide] = (await computer.sent()).filter((m) => m["t"] === "screen");
  assert.equal(wide?.["desk"], true);
  const narrow = await start(t, false, true, 480);
  assert.equal((await narrow.sent()).find((m) => m["t"] === "screen")?.["desk"], true, "a narrow window on a computer is not a phone");
});

test("a bar under a phone's page is told to the browser, the keyboard is not", async (t) => {
  const p = await start(t, true, true);
  await p.clear();
  const tall = (h: number) => p.page.evaluate(`document.querySelector(".w-live").style.height = "${h}px"; new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))`);
  await tall(542);
  assert.deepEqual(await p.sent(), [{ t: "screen", width: 390, height: 542 }]);
  await p.clear();
  await tall(310);
  assert.deepEqual(await p.sent(), []);
});

test("a dragged finger scrolls the page the other way and presses nothing; a tap still presses", async (t) => {
  const p = await start(t, true, true);
  await p.clear();
  await p.drag([200, 400], [200, 300]);
  const after = await p.sent();
  assert.deepEqual(after.filter((m) => m["t"] === "down"), []);
  const scrolled = after.filter((m) => m["t"] === "scroll");
  assert.ok(scrolled.length > 0, "it scrolled");
  assert.ok(scrolled.every((m) => (m["dy"] as number) > 0 && m["dx"] === 0), "a finger going up shows what is below");
  await p.clear();
  await p.page.touchscreen.tap(100, 100);
  assert.equal((await p.sent()).filter((m) => m["t"] === "down").length, 1);
  // some phones call a short drag a tap as well and send a press after it; this Chromium does not, so that press is made here
  await p.clear();
  await p.page.evaluate(`(() => {
    const el = document.querySelector(".w-live");
    const finger = (type, y) => el.dispatchEvent(new PointerEvent(type, { pointerType: "touch", pointerId: 7, clientX: 200, clientY: y, bubbles: true }));
    finger("pointerdown", 400); finger("pointermove", 388); finger("pointerup", 388);
    el.dispatchEvent(new MouseEvent("click", { clientX: 200, clientY: 388, bubbles: true }));
  })()`);
  assert.deepEqual((await p.sent()).filter((m) => m["t"] === "down"), [], "a press that follows a drag");
});

test("the keyboard's letters and the delete key are pressed on the page, and the box keeps nothing", async (t) => {
  const p = await start(t, true, true);
  await p.clear();
  await p.page.evaluate("window.view.keyboard()");
  await p.page.keyboard.insertText("hi");
  await p.page.keyboard.press("Backspace");
  assert.deepEqual(await p.sent(), [
    { t: "type", text: "h" },
    { t: "type", text: "i" },
    { t: "key", name: "Backspace", down: true },
    { t: "key", name: "Backspace", down: false },
  ]);
  assert.equal(await p.page.evaluate("document.querySelector('.w-live-keys').value"), "");
});

for (const phone of [false, true])
  test(`the press that takes the controls reaches the page (${phone ? "finger" : "mouse"})`, async (t) => {
    const p = await start(t, phone, false);
    await p.clear();
    // as the Work surface does it: the press bubbles up, and whoever hears it there asks for the controls
    await p.page.evaluate(`document.getElementById("root").addEventListener("click", () => window.view.expect(true), { once: true })`);
    if (phone) await p.page.touchscreen.tap(100, 300);
    else await p.page.mouse.click(100, 300);
    assert.deepEqual(await p.sent(), [], "nothing goes up before the controls are there");
    await p.page.evaluate(`window.view.take("pass")`);
    const after = await p.sent();
    assert.deepEqual(after.map((m) => m["t"]).slice(0, 4), ["control", "move", "down", "up"]);
    // a press long over is not sent when the controls are taken by their button
    await p.page.evaluate("window.view.setControl(false)");
    await p.page.mouse.click(100, 300);
    await p.page.evaluate("new Promise((r) => setTimeout(r, 20))");
    await p.clear();
    await p.page.evaluate(`window.view.expect(true); window.view.take("pass")`);
    assert.deepEqual((await p.sent()).filter((m) => m["t"] === "down"), []);
  });
