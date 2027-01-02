// A phone that loses its connection: the page says so, keeps Back, and opens by itself once the line is back. "Not here" is only said when Vyre answered.
import assert from "node:assert/strict";
import path from "node:path";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import type { Browser, Page } from "playwright-core";

const here = path.dirname(fileURLToPath(import.meta.url));
const LOST = "Couldn’t reach Vyre. This chat opens when your connection is back.";
const LOST_PAGE = "Couldn’t reach Vyre. This page opens when your connection is back.";
let own: Browser | null = null;
after(async () => void (await own?.close()));

const SCRIPT = `import { mount } from "./index.ts";
import type { SurfaceCtx } from "../surface.ts";
interface Line { line: { up: boolean; slow: string }; asked: number; tries: number; opened: unknown[]; held: Array<() => void>; acts: Array<{ name: string; key?: string }>; refuse: string; failOnce: string[]; watching: string[]; tick(): void; open(view: string, id: string): void; go(view: string, id: string): void }
const w = window as unknown as Line;
w.line = { up: true, slow: "" }; w.asked = 0; w.tries = 0; w.opened = []; w.held = []; w.failOnce = []; w.acts = []; w.refuse = "";
let clock = 1000;
let due: Array<() => void> = [];
const chat = (id: string) => ({ project: { id: "c", n: "c" }, thread: { id, n: "", who: [], line: "", at: "", st: "active", q: "", asks: [], live: null, only: null }, messages: [{ k: "m", by: "usr_b", t: "Words of " + id, at: "" }] });
const get = async (q: string, i?: { id?: string }): Promise<unknown> => {
  if (q.startsWith("session.")) return q === "session.principals" ? [] : { id: "usr_me", name: "Ana" };
  const cut = w.failOnce.indexOf(q);
  if (!w.line.up || cut >= 0) { if (cut >= 0) w.failOnce.splice(cut, 1); if (q === "phone.threads") w.tries++; throw Object.assign(new Error("x"), { code: "network" }); }
  if (q === "phone.thread") {
    w.asked++;
    const id = String(i?.id).split(":")[1]!;
    if (id === "gone") throw Object.assign(new Error("x"), { code: "threads.not_found" });
    if (w.line.slow === id) await new Promise<void>((r) => w.held.push(r));
    return chat(id);
  }
  if (q === "phone.home") return { cards: [], space: "", needs: 0, messages: 0, placeholder: "Ask" };
  if (q === "phone.record") return { name: "New site", channelId: "chn_1" };
  if (q === "phone.channel") return { thread: "main" };
  if (q === "phone.threads" || q === "phone.projectThreads") return { project: { id: i?.id, n: i?.id }, threads: [] };
  if (q === "phone.asks") return { asks: [], total: 0 };
  return null;
};
w.watching = [];
const data = { get, act: async (name: string, i: { key?: string }) => {
  w.acts.push({ name, key: i?.key });
  if (!w.line.up) throw Object.assign(new Error("x"), { code: "network", sentence: "Couldn’t reach Vyre. Check your connection and try again." });
  if (w.refuse) throw Object.assign(new Error("x"), { code: "denied", sentence: w.refuse });
  return { threadId: "thr_1" };
}, stream: () => ({ send() {}, close() {} }), watch: (q: string, i?: { id?: string; thread?: string }) => { const k = q + " " + (i?.id ?? i?.thread ?? ""); w.watching.push(k); return () => w.watching.splice(w.watching.indexOf(k), 1); } };
const later = (_ms: number, fn: () => void) => { due.push(fn); return () => { due = due.filter((x) => x !== fn); }; };
w.tick = () => { const now = due; due = []; for (const f of now) f(); };
w.open = (view: string, id: string) => {
  const s = mount(document.getElementById("host")!, { view, id, theme: "light", data, now: () => clock++, later, onAction() {}, onOpen: (t: unknown) => w.opened.push(t) } as unknown as SurfaceCtx);
  w.go = (v: string, i: string) => s.update({ view: v, id: i });
};`;

async function phone(): Promise<Page> {
  const r = await build({ stdin: { contents: SCRIPT, resolveDir: here, loader: "ts" }, bundle: true, format: "iife", write: false, platform: "browser", target: "es2022" });
  own ??= await chromium.launch({ args: ["--no-sandbox", "--disable-gpu"] });
  const p = await own.newPage({ viewport: { width: 420, height: 860 } });
  p.setDefaultTimeout(5000);
  await p.setContent(`<!doctype html><meta charset="utf-8"><div id="host"></div>`);
  await p.addScriptTag({ content: r.outputFiles[0]!.text });
  return p;
}
const words = (p: Page): Promise<string> => p.locator("#host").innerText();

test("a chat opened while the line is down says so, keeps Back, and opens when the line is back", async () => {
  const p = await phone();
  await p.evaluate(`line.up = false; open("thread", "c:a")`);
  assert.equal(await p.getByRole("alert").innerText(), LOST);
  await p.evaluate(`tick()`);
  await p.waitForFunction(`tries === 2`);
  assert.equal(await p.getByRole("alert").innerText(), LOST, "still down");
  await p.getByRole("button", { name: "Back" }).click();
  assert.deepEqual(await p.evaluate(`opened`), [{ kind: "back" }]);
  await p.evaluate(`line.up = true; tick()`);
  await p.getByText("Words of a").waitFor();
  assert.equal(await p.getByRole("alert").count(), 0);
  await p.close();
});

test("from one chat to another while the line is down: the first chat does not stay under the second one's address", async () => {
  const p = await phone();
  await p.evaluate(`open("thread", "c:a")`);
  await p.getByText("Words of a").waitFor();
  await p.evaluate(`line.up = false; go("thread", "c:b")`);
  await p.getByText(LOST).waitFor();
  assert.doesNotMatch(await words(p), /Words of a/);
  await p.evaluate(`line.up = true; tick()`);
  await p.getByText("Words of b").waitFor();
  await p.close();
});

test("a chat that is not there says that, keeps Back, and is not asked for again", async () => {
  const p = await phone();
  await p.evaluate(`open("thread", "c:gone")`);
  assert.equal(await p.getByRole("alert").innerText(), "This chat is not here, or you may not see it.");
  assert.equal(await p.getByRole("button", { name: "Back" }).count(), 1);
  await p.evaluate(`tick()`);
  assert.equal(await p.evaluate(`asked`), 1);
  await p.close();
});

test("a late answer for the chat that was left never shows in the chat that is open", async () => {
  const p = await phone();
  await p.evaluate(`line.slow = "a"; open("thread", "c:a")`);
  await p.waitForFunction(`held.length === 1`);
  await p.evaluate(`go("thread", "c:b")`);
  await p.getByText("Words of b").waitFor();
  await p.evaluate(`held[0]()`);
  await p.evaluate(`new Promise((r) => setTimeout(r, 0))`);
  assert.match(await words(p), /Words of b/);
  assert.doesNotMatch(await words(p), /Words of a/);
  assert.deepEqual(await p.evaluate(`watching`), ["phone.homeQuestion ", "phone.reminders ", "phone.threads c:b", "phone.asks ", "phone.thread c:b", "room.live b", "room.work b", "phone.asks ", "session.principals "], "nothing of the chat that was left is still listened to (the second asks is the open chat's own line)");
  await p.close();
});

test("a line that drops only while a project's name is read never says the project was not found", async () => {
  const p = await phone();
  await p.evaluate(`failOnce.push("phone.record"); open("threads", "prj_1")`);
  await p.getByRole("alert").waitFor();
  assert.equal(await p.getByRole("alert").innerText(), LOST_PAGE);
  await p.evaluate(`tick()`);
  await p.getByText("New site").waitFor();
  assert.doesNotMatch(await words(p), /not found/);
  await p.close();
});

test("Home says it too, without a Back that leads nowhere", async () => {
  const p = await phone();
  await p.evaluate(`line.up = false; open("home", "")`);
  assert.equal(await p.getByRole("alert").innerText(), LOST_PAGE);
  assert.equal(await p.getByRole("button", { name: "Back" }).count(), 0);
  await p.evaluate(`line.up = true; tick()`);
  await p.locator(".hm").waitFor();
  assert.equal(await p.getByRole("alert").count(), 0);
  await p.close();
});

test("between two pages while the line is down, Back is there on the one that has a way back and gone on Home", async () => {
  const p = await phone();
  const back = (): Promise<number> => p.getByRole("button", { name: "Back" }).count();
  await p.evaluate(`line.up = false; open("home", "")`);
  assert.equal(await p.getByRole("alert").innerText(), LOST_PAGE);
  assert.equal(await back(), 0);
  await p.evaluate(`go("threads", "prj_1")`);
  await p.getByRole("button", { name: "Back" }).waitFor();
  await p.evaluate(`document.querySelector(".lost").marked = true; tick()`);
  await p.evaluate(`new Promise((r) => setTimeout(r, 0))`);
  assert.equal(await p.evaluate(`document.querySelector(".lost").marked`), true, "a try that fails again does not say it again");
  await p.evaluate(`go("home", "")`);
  await p.waitForFunction(`!document.querySelector(".lost")?.marked`);
  assert.equal(await p.getByRole("alert").innerText(), LOST_PAGE);
  assert.equal(await back(), 0);
  await p.close();
});

for (const [id, opens] of [["agent:agt_a", { kind: "chat", id: "thr_1", swap: true }], ["person:usr_b", { kind: "chat", id: "thr_1", swap: true }], ["project:prj_1", { kind: "thread", id: "prj_1:main", swap: true }]] as const)
  test(`a chat that is still being found when the line is down opens by itself once it is back (${id})`, async () => {
    const p = await phone();
    await p.evaluate(`line.up = false; open("talk", "${id}")`);
    assert.equal(await p.getByRole("alert").innerText(), LOST);
    assert.equal(await p.getByRole("button", { name: "Back" }).count(), 1);
    await p.evaluate(`tick()`);
    await p.evaluate(`new Promise((r) => setTimeout(r, 0))`);
    assert.equal(await p.getByRole("alert").innerText(), LOST, "still down");
    assert.deepEqual(await p.evaluate(`opened`), []);
    await p.evaluate(`line.up = true; tick()`);
    await p.waitForFunction(`opened.length === 1`);
    assert.deepEqual(await p.evaluate(`opened`), [opens]);
    // the first try may have arrived although its answer was lost: a new try must be the same request
    const keys = (await p.evaluate(`acts.map((a) => a.key)`)) as Array<string | undefined>;
    assert.equal(new Set(keys).size <= 1, true, `one opening, one key: ${keys.join(", ")}`);
    await p.close();
  });

test("a refusal that comes after the line is back is said, and not asked again", async () => {
  const p = await phone();
  await p.evaluate(`line.up = false; open("talk", "agent:agt_a")`);
  await p.getByText(LOST).waitFor();
  await p.evaluate(`line.up = true; refuse = "You can not talk to this agent."; tick()`);
  await p.getByText("You can not talk to this agent.").waitFor();
  assert.doesNotMatch(await words(p), /reach Vyre/);
  await p.evaluate(`tick()`);
  assert.equal(await p.evaluate(`acts.length`), 2);
  await p.close();
});

test("leaving while a chat is being found ends the tries", async () => {
  const p = await phone();
  await p.evaluate(`line.up = false; open("talk", "agent:agt_a")`);
  await p.getByText(LOST).waitFor();
  await p.evaluate(`line.up = true; go("home", "")`);
  await p.locator(".hm").waitFor();
  await p.evaluate(`tick()`);
  await p.evaluate(`new Promise((r) => setTimeout(r, 0))`);
  assert.deepEqual(await p.evaluate(`opened`), []);
  await p.close();
});
