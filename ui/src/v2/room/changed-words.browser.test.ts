// A yes is for words somebody had time to read: words that change in the card on screen hold Allow for a moment.
import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import { closeBrowser, openSurface } from "../harness/browser.ts";

test.after(closeBrowser);

const page = `
import { createCards } from "./card.ts";
const w = window;
const root = document.createElement("div");
document.querySelector(".v2").replaceChildren(root);
w.t = 0; w.sent = []; w.holds = {}; const watch = {};
const ctx = { now: () => w.t, later: () => () => undefined, data: {
  get: async (name, i) => ({ blocks: [], closed: false, ...w.holds[i.id ?? i.taskId ?? i.task] }),
  watch: (name, i, cb) => { watch[i.task] = cb; return () => undefined; },
  act: async (name, i) => { w.sent.push(i.answer + " " + i.digest); return {}; },
} };
const cards = createCards(root, () => ctx);
w.change = (task, h) => { w.holds[task] = h; watch[task]?.({ blocks: [], closed: false, ...h }); };
w.start = (holds) => {
  w.holds = holds;
  const asks = Object.keys(holds).map((task) => ({ k: "ask", id: "m_" + task, by: "agt_a", question: "Q " + task, what: "", task, yes: "Allow", no: "Deny" }));
  root.innerHTML = "<div class=\\"sc\\"><div class=\\"at pg thr\\"><div class=\\"chat\\"></div></div><div class=\\"cm-dock\\"><div data-askgroup>" + asks.map((a) => "<div data-askcard=\\"" + a.id + "\\"></div>").join("") + "</div></div></div>";
  cards.draw("th", asks, "usr_me", {});
};
`;

async function open(holds: Record<string, object>) {
  const { outputFiles } = await build({ stdin: { contents: page, resolveDir: import.meta.dirname, loader: "js" }, bundle: true, write: false, format: "iife" });
  const s = await openSurface("room", { view: "room", id: "c:th_key", size: { width: 390, height: 800 } });
  await s.page.evaluate(outputFiles[0]!.text);
  await s.page.evaluate((h) => (window as never as { start(h: object): void }).start(h), holds);
  await s.page.waitForFunction(() => !!document.querySelector(".askc .prb"));
  const at = (t: number) => s.page.evaluate((v) => void ((window as never as { t: number }).t = v), t);
  const press = (answer: "yes" | "no") => s.page.evaluate((a) => [...document.querySelectorAll<HTMLElement>(`.askc [data-answer="${a}"]`)].find((b) => b.getClientRects().length)!.click(), answer);
  const change = async (task: string, hold: object, words: string) => {
    await s.page.evaluate(([k, h]) => (window as never as { change(k: string, h: unknown): void }).change(k as string, h), [task, hold] as const);
    await s.page.waitForFunction((w) => document.querySelector("[data-askgroup]")!.textContent!.includes(w), words);
  };
  const go = (to: "next" | "prev") => s.page.evaluate((k) => document.querySelector<HTMLElement>("#rm-ask" + k)!.click(), to);
  const sent = () => s.page.evaluate(() => (window as never as { sent: string[] }).sent);
  const readOn = () => s.page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".askc [data-readon]")].find((b) => b.getClientRects().length)!.click());
  const toEnd = () => s.page.evaluate(() => {
    const box = [...document.querySelectorAll<HTMLElement>(".askwords")].find((b) => b.clientHeight > 0)!;
    box.scrollTop = box.scrollHeight;
    box.dispatchEvent(new Event("scroll"));
  });
  const allow = () => s.page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.askc [data-answer="yes"]')].some((b) => b.getClientRects().length > 0));
  const scrolled = () => s.page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".askwords")].find((b) => b.clientHeight > 0)!.scrollTop);
  const gone = (task: string) => s.page.evaluate((k) => (window as never as { change(k: string, h: unknown): void }).change(k, { closed: true }), task);
  return { at, press, change, go, sent, gone, readOn, toEnd, allow, scrolled, close: () => s.close() };
}

const hold = (summary: string, digest: string) => ({ title: "Post a check-in?", summary, digest });

const long = (last: string): string => [...Array.from({ length: 60 }, (_, i) => "Line " + (i + 1) + " of the report."), last].join("\n\n");

test("a long request read to its end must be read again when its last line changes", { timeout: 60_000 }, async () => {
  const s = await open({ a: hold(long("We are on time."), "d1") });
  await s.toEnd();
  assert.equal(await s.allow(), true, "read, so Allow stands");
  await s.change("a", hold(long("We are three weeks late."), "d2"), "three weeks late");
  assert.equal(await s.allow(), false);
  assert.equal(await s.scrolled(), 0, "the new words are read from their beginning");
  await s.toEnd();
  assert.equal(await s.allow(), true, "read again, so Allow is back");
  await s.close();
});

test("the second press of a double press does not read a long request to its end for you", { timeout: 60_000 }, async () => {
  const s = await open({ a: hold("Short.", "s1"), b: hold(long("The end."), "b1") });
  await s.at(5000);
  await s.press("yes");
  await s.gone("a");
  await s.at(5500);
  await s.readOn();
  assert.equal(await s.scrolled(), 0);
  await s.at(6000);
  await s.readOn();
  assert.notEqual(await s.scrolled(), 0);
  await s.close();
});

test("words that change under the finger are not allowed by the press already on its way", { timeout: 60_000 }, async () => {
  const s = await open({ a: hold("We are on time.", "d1") });
  await s.at(5000);
  await s.change("a", hold("We are three weeks late.", "d2"), "three weeks late");
  await s.at(5050);
  await s.press("yes");
  assert.deepEqual(await s.sent(), []);
  await s.at(5900);
  await s.press("yes");
  assert.deepEqual(await s.sent(), ["yes d2"]);
  await s.close();
});

test("No works at once on words that just changed", { timeout: 60_000 }, async () => {
  const s = await open({ a: hold("We are on time.", "d1") });
  await s.at(5000);
  await s.change("a", hold("We are three weeks late.", "d2"), "three weeks late");
  await s.press("no");
  assert.deepEqual((await s.sent()).map((x) => x.split(" ")[0]), ["no"]);
  await s.close();
});

test("a request that changed while another one was in view holds Allow when it comes back", { timeout: 60_000 }, async () => {
  const s = await open({ a: hold("We are on time.", "d1"), b: hold("Nothing new.", "b1") });
  await s.at(5000);
  await s.go("next");
  await s.change("a", hold("We are three weeks late.", "d2"), "three weeks late");
  await s.at(9000);
  await s.go("prev");
  await s.at(9050);
  await s.press("yes");
  assert.deepEqual(await s.sent(), []);
  await s.close();
});
