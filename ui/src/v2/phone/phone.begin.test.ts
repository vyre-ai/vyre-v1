// Add a goal on a phone: the project's main chat opens, and the sentence stands in its message box for the person to finish.
// @reads /ui/src/v2/phone/index.ts
// @reads /ui/src/v2/phone/talk.ts
import assert from "node:assert/strict";
import path from "node:path";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import type { Browser, Page } from "playwright-core";

const here = path.dirname(fileURLToPath(import.meta.url));
let own: Browser | null = null;
after(async () => void (await own?.close()));

const SCRIPT = `import { mount } from "./index.ts";
import type { SurfaceCtx } from "../surface.ts";
interface Win { opened: unknown[]; refuse: string; slow: boolean; held: Array<() => void>; open(view: string, id: string): void; go(view: string, id: string): void }
const w = window as unknown as Win;
w.opened = []; w.refuse = ""; w.slow = false; w.held = [];
const chat = (id: string) => { const [p, t] = id.split(":"); return { project: { id: p, n: p }, thread: { id: t, n: "", who: [], line: "", at: "", st: "active", q: "", asks: [], live: null, only: null }, messages: [{ k: "m", by: "usr_b", t: "Words of " + t, at: "" }] }; };
const get = async (q: string, i?: { id?: string; projectId?: string; channelId?: string }): Promise<unknown> => {
  if (q.startsWith("session.")) return q === "session.principals" ? [] : { id: "usr_me", name: "Ana" };
  if (q === w.refuse) throw Object.assign(new Error("x"), { sentence: "You cannot open this chat." });
  if (q === "phone.record") { if (w.slow) await new Promise<void>((r) => w.held.push(r)); return { name: "New site", channelId: "chn_" + i?.projectId }; }
  if (q === "phone.channel") return { thread: "thr_main_of_" + i?.channelId };
  if (q === "phone.thread") return chat(String(i?.id));
  if (q === "phone.projectThreads") return { project: { id: i?.id, n: i?.id }, threads: [] };
  if (q === "phone.home") return { cards: [], space: "", needs: 0, messages: 0, placeholder: "Ask" };
  if (q === "phone.asks") return { asks: [], total: 0 };
  return null;
};
const data = { get, act: async () => ({}), stream: () => ({ send() {}, close() {} }), watch: () => () => undefined };
w.open = (view: string, id: string) => {
  const s = mount(document.getElementById("host")!, { view, id, theme: "light", data, now: () => 1000, later: () => () => undefined, onAction() {}, onOpen: (t: unknown) => w.opened.push(t) } as unknown as SurfaceCtx);
  w.go = (v: string, i: string) => s.update({ view: v, id: i });
};`;

const MAIN = "prj_1:thr_main_of_chn_prj_1";
interface Phone { p: Page; go(view: string, id: string): Promise<void>; opened(): Promise<unknown[]>; box(): Promise<string> }

/** A phone that shows the project's list of threads, as it does under the goal page. */
async function phone(set = ""): Promise<Phone> {
  const r = await build({ stdin: { contents: SCRIPT, resolveDir: here, loader: "ts" }, bundle: true, format: "iife", write: false, platform: "browser", target: "es2022" });
  own ??= await chromium.launch({ args: ["--no-sandbox", "--disable-gpu"] });
  const p = await own.newPage({ viewport: { width: 420, height: 860 } });
  p.setDefaultTimeout(5000);
  await p.setContent(`<!doctype html><meta charset="utf-8"><div id="host"></div>`);
  await p.addScriptTag({ content: r.outputFiles[0]!.text });
  await p.evaluate(`${set}; window.open("threads", "prj_1")`);
  await p.locator("[data-a=newthread]").first().waitFor();
  return {
    p,
    go: async (view, id) => void (await p.evaluate(`window.go(${JSON.stringify(view)}, ${JSON.stringify(id)})`)),
    opened: () => p.evaluate("window.opened"),
    box: () => p.locator("textarea[data-in=draft]").inputValue(),
  };
}
const words = (f: Phone, t: string) => f.p.getByText(`Words of ${t}`, { exact: true }).waitFor();
const opens = (f: Phone) => f.p.waitForFunction("window.opened.length > 0");

test("the main chat takes the place of the screen in between, and the sentence is begun with the cursor behind it", async () => {
  const f = await phone();
  await f.go("talk", "project:prj_1");
  await opens(f);
  assert.deepEqual(await f.opened(), [{ kind: "thread", id: MAIN, swap: true }]);
  await f.go("thread", MAIN);
  await words(f, "thr_main_of_chn_prj_1");
  await f.p.waitForFunction(`document.querySelector("textarea[data-in=draft]")?.value !== ""`);
  assert.equal(await f.box(), "Set a goal to ");
  const at = await f.p.evaluate("(() => { const b = document.activeElement; return [b?.dataset?.in, b?.selectionStart, b?.selectionEnd]; })()");
  assert.deepEqual(at, ["draft", 14, 14]);
  await f.p.close();
});

test("words already typed in that chat stay, behind the beginning", async () => {
  const f = await phone();
  await f.go("thread", MAIN);
  await words(f, "thr_main_of_chn_prj_1");
  await f.p.locator("textarea[data-in=draft]").fill("Reach 40 clinics");
  await f.go("threads", "prj_1");
  await f.go("talk", "project:prj_1");
  await opens(f);
  await f.go("thread", MAIN);
  await f.p.waitForFunction(`document.querySelector("textarea[data-in=draft]")?.value.startsWith("Set a goal")`);
  assert.equal(await f.box(), "Set a goal to reach 40 clinics");
  await f.p.close();
});

test("it is begun once: the same chat opened later, or another one opened first, has an untouched box", async () => {
  const f = await phone();
  await f.go("talk", "project:prj_1");
  await opens(f);
  await f.go("thread", "prj_1:thr_other");
  await words(f, "thr_other");
  assert.equal(await f.box(), "");
  await f.go("thread", MAIN);
  await words(f, "thr_main_of_chn_prj_1");
  assert.equal(await f.box(), "");
  await f.p.close();
});

test("a main chat that cannot be read says why, and nothing opens", async () => {
  const f = await phone(`window.refuse = "phone.channel"`);
  await f.go("talk", "project:prj_1");
  await f.p.getByText("You cannot open this chat.").waitFor();
  assert.deepEqual(await f.opened(), []);
  await f.p.close();
});

test("a project's main chat with no row yet says the project's name once, not Chat", async () => {
  const f = await phone();
  await f.go("thread", MAIN);
  await words(f, "thr_main_of_chn_prj_1");
  const cap = f.p.locator(".at-top .cap-t");
  await cap.waitFor();
  assert.equal(await cap.innerText(), "New site");
  assert.equal(await f.p.locator(".at-top .cap small").count(), 0);
  await f.p.close();
});

test("who went back while the chat was looked for is not pulled into it", async () => {
  const f = await phone();
  await f.p.evaluate("window.slow = true");
  await f.go("talk", "project:prj_1");
  await f.p.waitForFunction("window.held.length > 0");
  await f.go("find", "");
  await f.p.evaluate("window.held.forEach((r) => r())");
  await f.p.evaluate("new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))");
  assert.deepEqual(await f.opened(), []);
  await f.p.close();
});
