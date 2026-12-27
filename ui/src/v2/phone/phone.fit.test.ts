// What a narrow phone does to words and buttons: long words wrap, own lines stay lines, and every button on the way to an answer is big enough for a finger.
// @reads /ui/src/v2/room/room.css
import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { closeBrowser, openSurface } from "../harness/browser.ts";
import { emptyData, bodyOf } from "./screens.ts";
import { viewThread } from "./threads.ts";
import type { Home, Msg, Thread } from "./types.ts";

after(closeBrowser);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const LONG = "https://example.com/" + "averylongaddresswithoutanybreak".repeat(4);

async function show(html: string) {
  const s = await openSurface("phone", { view: "home", size: { width: 360, height: 780 } });
  const css = fs.readFileSync(path.join(HERE, "../room/room.css"), "utf8");
  await s.page.evaluate(`(() => { const e = document.createElement("style"); e.textContent = ${JSON.stringify(css)}; document.head.prepend(e); document.querySelector(".v2-phone").innerHTML = ${JSON.stringify(html)}; })()`);
  return s;
}
const heights = (sel: string): string => `[...document.querySelectorAll(${JSON.stringify(sel)})].map((b) => Math.round(b.getBoundingClientRect().height))`;
const chat = (messages: Msg[]): Thread => ({ project: { id: "c", n: "" }, thread: { id: "thr_1", n: "Mira", who: ["agt_q"], line: "", at: "", st: "active", q: "", asks: [], live: null, only: null }, messages });
const people = { me: "usr_me", names: { agt_q: "Mira" } };

test("your own message keeps its lines, and a long address in it stays on the screen", async () => {
  const s = await show(viewThread(chat([{ k: "m", by: "usr_me", at: "", t: "one\ntwo\nthree" }, { k: "m", by: "usr_me", at: "", t: LONG }]), {}, "", people));
  const [lines, long] = await s.page.evaluate<number[][]>(`[...document.querySelectorAll(".ms.me .ms-t")].map((e) => [Math.round(e.getBoundingClientRect().height), e.scrollWidth - e.clientWidth, Math.round(e.getBoundingClientRect().left)])`);
  assert.ok(lines![0]! > 80, `three lines, not one: ${lines![0]}`);
  assert.ok(long![1]! <= 0 && long![2]! >= 0, `inside its bubble: ${long}`);
});

test("the approval card: a label is one line, and its buttons and boxes fit a finger", async () => {
  const s = await show(`<div class="sc"><div class="at pg"><div class="chat"><div data-askcard="a"><div class="askc"><div><b>Mira wants to create an agent</b><div class="hold"><div class="hrow"><span class="hl">Instructions</span><span class="ht">Answer the mail of the clinics every morning and say what is left.</span></div></div><div class="qopts"><button class="qopt">Yes</button></div><input class="qown"><div class="prb"><button class="do">Allow</button><button class="undo">Deny</button></div></div></div></div></div></div></div>`);
  assert.equal(await s.page.evaluate(`(() => { const r = document.createRange(); r.selectNodeContents(document.querySelector(".hl")); return r.getClientRects().length; })()`), 1, "Instructions on one line");
  for (const h of await s.page.evaluate<number[]>(heights("[data-askcard] button, [data-askcard] input"))) assert.ok(h >= 44, String(h));
  assert.equal(await s.page.evaluate(`getComputedStyle(document.querySelector(".qown")).fontSize`), "16px", "a smaller box makes an iPhone zoom in");
});

test("the next steps under an answer are words side by side: each fits a finger, a long one wraps, and the line under it stays close to the word", async () => {
  const long = "Send the whole list to everybody in the team and tell them that it is new";
  type Pressed = { top: number; h: number; right: number; border: string; bg: string };
  const drawn = async (...options: string[]): Promise<Pressed[]> => {
    const s = await show(viewThread(chat([{ k: "m", by: "agt_q", at: "", t: "Which one?\n\n```choices\n" + options.join("\n") + "\n```\n" }]), {}, "", people));
    return s.page.evaluate<Pressed[]>(`[...document.querySelectorAll("[data-act=pick-option]")].map((e) => { const r = e.getBoundingClientRect(), c = getComputedStyle(e); return { top: Math.round(r.top), h: Math.round(r.height), right: Math.round(r.right), border: c.boxShadow, bg: c.backgroundPositionY }; })`);
  };
  const at = [...(await drawn("Contacts", "My email")), ...(await drawn(long))]; // only the newest answer has buttons, and at most two
  assert.equal(at.length, 3);
  assert.equal(at[0]!.top, at[1]!.top, "side by side");
  assert.ok(at[2]!.h > at[0]!.h && at[2]!.right <= 360, JSON.stringify(at[2]));
  for (const b of at) assert.ok(b.h >= 44 && b.border === "none" && /6px/.test(b.bg), JSON.stringify(b));
});

test("the buttons between messages fit a finger", async () => {
  const s = await show(viewThread({ ...chat([{ k: "note", t: "Mira started a thread", to: "thr_2" }, { k: "settled", by: "agt_q", t: "Inbox check ran", m: "", body: ["8 new"] }, { k: "m", id: "m1", by: "usr_me", at: "", t: "@Clara hello" }]), absent: { thread: "thr_1", message: "m1", agents: ["agt_c"], mayAdd: true } } as never, {}, "", people));
  const all = await s.page.evaluate<number[]>(heights("button.nt, .se-h, .nt.ab .hb-b"));
  assert.equal(all.length, 3);
  for (const h of all) assert.ok(h >= 44, String(all));
});

test("Home says in words how many things need you, and a long Space name leaves room for the signs beside it", async () => {
  const home = { space: "The Very Long Name Of A Company With Many Words", needs: 2, messages: 3, placeholder: "Ask", cards: [{ id: "g1", n: "Calls", num: "3", of: "of 10", st: "", now: "" }] } as Home;
  const s = await show(bodyOf("home", { ...emptyData(), home }, { draft: "", meOpen: false } as never));
  const line = "button.hm-lic";
  assert.equal(await s.page.innerText(line), "2 things need you");
  assert.equal(await s.page.evaluate(`document.querySelector("${line}").dataset.a`), "asks");
  for (const h of await s.page.evaluate<number[]>(heights(line))) assert.ok(h >= 44, String(h));
  const [name, signs, search, me] = await s.page.evaluate<{ l: number; r: number }[]>(`[".nwb b", ".hm-s", ".hm-se", ".hm-me"].map((q) => { const r = document.querySelector(q).getBoundingClientRect(); return { l: Math.round(r.left), r: Math.round(r.right) }; })`);
  assert.ok(name!.r <= signs!.l && signs!.r <= search!.l && me!.r <= 360, JSON.stringify([name, signs, search, me]));
  assert.ok(name!.r - name!.l > 60, "the name is still read");
  const one = bodyOf("home", { ...emptyData(), home: { ...home, needs: 1 } }, { draft: "", meOpen: false } as never);
  assert.match(one, />1 thing needs you</);
  assert.doesNotMatch(bodyOf("home", { ...emptyData(), home: { ...home, needs: 0 } }, { draft: "", meOpen: false } as never), /hm-lic/);
});

test("one very long word stays inside its project card", async () => {
  const word = "Antidisestablishmentarianism".repeat(4);
  const home = { space: "Acme", needs: 1, messages: 0, placeholder: "Ask", cards: [{ id: "g1", n: word, num: "3", of: "of 10", st: "", now: word, ask: { id: "a1", q: word } }] } as Home;
  const s = await show(bodyOf("home", { ...emptyData(), home }, { draft: "", meOpen: false } as never));
  const out = await s.page.evaluate<number[]>(`[...document.querySelectorAll(".pc-n, .pc-s, .pca")].map((e) => e.scrollWidth - e.clientWidth)`);
  assert.equal(out.length, 3);
  for (const o of out) assert.ok(o <= 0, String(out));
});
