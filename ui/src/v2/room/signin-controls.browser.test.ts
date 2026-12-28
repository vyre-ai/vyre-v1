// The person keeps the controls, and a password is never shown or sent where the agent could read it. Terminal and browser, a stand-in for the server. Found by guard.
import test from "node:test";
import assert from "node:assert/strict";
import * as esbuild from "esbuild";
import { closeBrowser, openSurface } from "../harness/browser.ts";

test.after(closeBrowser);
/** What the page holds for these tests. */
interface Stand {
  GuardS: { createSignins(...a: unknown[]): unknown };
  signins: { open(thread: string, ask: unknown, ended: () => void): void };
  ask: { q: { signin: { site: string } } };
  line: { frame(m: unknown): void; state(s: string): void };
  watchOn: unknown;
  acts: unknown[][];
  held: boolean;
  refuse?: boolean;
  failAnswer?: boolean;
}
interface Waits { waitForSelector(q: string): Promise<unknown>; click(q: string): Promise<void>; screenshot(o: { path: string }): Promise<unknown> }
type Surface = Awaited<ReturnType<typeof openSurface>>;
const src = `export { createSignins } from "./signin.ts";`;
const js = (await esbuild.build({ stdin: { contents: src, resolveDir: new URL(".", import.meta.url).pathname, loader: "ts" }, bundle: true, write: false, format: "iife", globalName: "GuardS", loader: { ".css": "empty" }, logLevel: "error" })).outputFiles[0]!.text;

const start = async (surface: "terminal" | "browser") => {
  const s = await openSurface("room", { id: "web" });
  await s.waitFor(".v-box");
  await s.page.evaluate(js.replace(/^(?:"use strict";\s*)?var GuardS/, "window.GuardS"));
  await s.page.evaluate((surface) => {
    const w = window as unknown as Stand;
    w.acts = []; w.held = false; w.line = null; w.watchOn = null;
    const data = {
      // the hold as the server keeps it: one per person, a second take by the same person is the same hold, a give ends it
      act: async (n: string, i: { line?: string }) => {
        await new Promise((r) => setTimeout(r, 40));
        if (w.refuse && n.endsWith("signin.input")) throw { sentence: "You do not have the keyboard here." };
        if (w.failAnswer && n === "room.answer.question") throw { sentence: "no" };
        if (n.endsWith(".take")) w.held = true;
        if (n.endsWith(".give")) w.held = false;
        w.acts.push([n.replace("room.signin.", ""), i.line ?? null, w.held]);
        if (n.endsWith(".take")) return { lease: "l" + w.acts.length, nextSeq: 0 };
      },
      get: async () => ({ s: "may" }),
      watch: (_n: string, _i: unknown, on: (v: unknown) => void) => { w.watchOn = on; setTimeout(() => on({ lines: [["", "Password:"]], running: true }), 5); return () => { w.watchOn = null; }; },
      stream: (_n: string, _i: unknown, on: { state(s: string): void }) => { w.line = on; setTimeout(() => on.state("open"), 5); return { send: () => {}, close: () => {} }; },
    };
    w.signins = w.GuardS.createSignins({ data }, { people: new Map(), me: "me" }, () => {}, () => true);
    w.ask = { k: "ask", id: "q:b", q: { block: "b", signin: { surface, agentId: "cy", terminalId: "t1", site: "x" } } };
  }, surface);
  return s;
};
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const box = (s: Surface) => s.page.evaluate(() => { const e = document.querySelector(".v2-signin .si-in") as HTMLInputElement | null; return e && { type: e.type, value: e.value }; });
const screen = (hidden: boolean) => ({ t: "screen", rev: 1, text: "Password:", cols: 80, rows: 24, cursor: { x: 9, y: 0 }, history: 0, hidden });

test("DROP: a line that drops does not show the half-typed password", async () => {
  const s = await start("terminal");
  await s.page.evaluate(() => (window as unknown as Stand).signins.open("t", (window as unknown as Stand).ask, () => {}));
  await (s.page as unknown as Waits).waitForSelector(".v2-signin .si-in");
  await wait(60);
  await s.page.evaluate((m: unknown) => (window as unknown as Stand).line.frame(m), screen(true));
  await s.page.keyboard.type("hunter2");
  await s.page.evaluate(() => (window as unknown as Stand).line.state("reconnecting"));
  await wait(60);
  const b = await box(s);
  console.log("DROP box after the line dropped", JSON.stringify(b));
  await (s.page as unknown as Waits).screenshot({ path: "shots-evidence/signin-drop.png" });
  await s.close();
  assert.equal(b.type, "password");
});

for (const surface of ["browser", "terminal"] as const)
  test(`TWICE ${surface}: a double press leaves the person at the controls`, async () => {
    const s = await start(surface);
    await s.page.evaluate(() => { const w = window as unknown as Stand; w.signins.open("t", w.ask, () => {}); w.signins.open("t", w.ask, () => {}); });
    await wait(300);
    const r = await s.page.evaluate(() => ({ acts: (window as unknown as Stand).acts, held: (window as unknown as Stand).held, panels: document.querySelectorAll(".v2-signin").length, done: (document.querySelector(".v2-signin .si-done") as HTMLButtonElement | null)?.disabled === false, note: (document.querySelector(".v2-signin .si-note") as HTMLButtonElement | null)?.textContent }));
    console.log("TWICE", surface, JSON.stringify(r));
    await s.close();
    assert.equal(r.held, true);
  });

const openTerm = async () => {
  const s = await start("terminal");
  await s.page.evaluate(() => (window as unknown as Stand).signins.open("t", (window as unknown as Stand).ask, () => {}));
  await (s.page as unknown as Waits).waitForSelector(".v2-signin .si-in");
  await wait(60);
  await s.page.evaluate((m: unknown) => (window as unknown as Stand).line.frame(m), screen(true));
  return s;
};
const lines = (s: Surface) => s.page.evaluate(() => (window as unknown as Stand).acts.filter((a) => a[0] === "input").map((a) => a[1]));

test("CONTROL: a password typed at the hidden prompt is sent once", async () => {
  const s = await openTerm();
  await s.page.keyboard.type("hunter2"); await s.page.keyboard.press("Enter"); await wait(150);
  const l = await lines(s); await s.close();
  assert.deepEqual(l, ["hunter2"]);
});

test("FLIP: the password question ends while somebody types; Enter does not send it to the command line", async () => {
  const s = await openTerm();
  await s.page.keyboard.type("hunter2");
  await s.page.evaluate((m: unknown) => (window as unknown as Stand).line.frame({ ...m, rev: 2, text: "sudo: timed out\nagent@space:~$" }), screen(false));
  await wait(60);
  const b = await box(s);
  await s.page.keyboard.press("Enter"); await wait(150);
  const l = await lines(s);
  console.log("FLIP box", JSON.stringify(b), "sent", JSON.stringify(l));
  await s.close();
  assert.deepEqual(l, []);
  assert.ok(!(b.type === "text" && b.value === "hunter2"));
});

for (const surface of ["browser", "terminal"] as const)
  test(`DONEFAIL ${surface}: Done handed the controls back but the answer was not saved; the panel does not pretend`, async () => {
    const s = await start(surface);
    await s.page.evaluate(() => { const w = window as unknown as Stand; w.failAnswer = true; w.signins.open("t", w.ask, () => {}); });
    await (s.page as unknown as Waits).waitForSelector(".v2-signin .si-done:not([disabled])");
    await wait(80);
    await (s.page as unknown as Waits).click(".v2-signin .si-done"); await wait(250);
    const r = await s.page.evaluate(() => ({ held: (window as unknown as Stand).held, note: (document.querySelector(".v2-signin .si-note") as HTMLButtonElement | null)?.textContent, canType: !!document.querySelector(".v2-signin .w-live, .v2-signin .si-in"), again: (document.querySelector(".v2-signin .si-again") as HTMLButtonElement | null)?.hidden === false }));
    console.log("DONEFAIL", surface, JSON.stringify(r));
    await s.close();
    assert.ok(r.held || !r.canType);
  });

test("REOPEN: close, then open at once; the late hand-back does not take the new hold", async () => {
  const s = await start("terminal");
  await s.page.evaluate(() => { const w = window as unknown as Stand; w.signins.open("t", w.ask, () => {}); });
  await wait(200);
  await s.page.evaluate(() => { const w = window as unknown as Stand; (document.querySelector(".v2-signin .si-x") as HTMLButtonElement | null).click(); w.signins.open("t", w.ask, () => {}); });
  await wait(400);
  const r = await s.page.evaluate(() => ({ acts: (window as unknown as Stand).acts.map((a) => a[0]), held: (window as unknown as Stand).held, panels: document.querySelectorAll(".v2-signin").length }));
  console.log("REOPEN", JSON.stringify(r));
  await s.close();
  assert.ok(r.held && r.panels === 1);
});

test("REFUSED: the server refuses a line; the panel says the controls are gone and takes no more typing", async () => {
  const s = await openTerm();
  await s.page.evaluate(() => { (window as unknown as Stand).refuse = true; });
  await s.page.keyboard.type("hunter2"); await s.page.keyboard.press("Enter"); await wait(150);
  const r = await s.page.evaluate(() => ({ note: (document.querySelector(".v2-signin .si-note") as HTMLButtonElement | null)?.textContent, field: !!document.querySelector(".v2-signin .si-in"), text: document.body.innerText.includes("hunter2") }));
  console.log("REFUSED", JSON.stringify(r));
  await s.close();
  assert.ok(!r.field && /control/.test(r.note) && !r.text);
});
