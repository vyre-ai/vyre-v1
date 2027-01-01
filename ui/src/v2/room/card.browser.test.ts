// The phone draws the chat again after each change. The link of an invitation allowed there stays until Done, and Copy takes the whole link.
import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { closeBrowser, openSurface } from "../harness/browser.ts";

test.after(closeBrowser);

const page = `
import { createCards } from "./card.ts";
const w = window;
const root = document.createElement("div");
document.querySelector(".v2").replaceChildren(root);
const hold = { title: "Invite ann@example.com?", blocks: [], digest: "d1", closed: false };
const link = "https://acme.example/v2/join/tok_1";
const ctx = { now: () => 0, later: () => () => undefined, copy: async (t) => { w.copied = t; }, data: {
  get: async () => ({ ...hold }), watch: () => () => undefined,
  act: async (name) => name === "room.answer" ? (hold.closed = true, { ok: true, invited: { link, email: "ann@example.com" } }) : {},
} };
const cards = createCards(root, () => ctx);
const ask = { k: "ask", id: "m1", by: "agt_a", question: "Invite?", what: "", task: "tk_1", yes: "Allow", no: "Deny" };
w.draw = (thread, asks) => {
  root.innerHTML = "<div class=\\"at thr\\">" + asks.map(() => "<div data-askcard=\\"m1\\"></div>").join("") + "<div data-asklinks></div></div>";
  cards.draw(thread, asks, "usr_me", {});
};
w.open = () => w.draw("th", [ask]);
w.open();
`;

test("on the phone the link shows after Allow, stays when the request is gone, is copied whole, and goes with Done", async () => {
  const s = await openSurface("room", { view: "room", id: "c:th_key" });
  const { outputFiles } = await build({ stdin: { contents: page, resolveDir: import.meta.dirname, loader: "js" }, bundle: true, write: false, format: "iife" });
  await s.page.evaluate(outputFiles[0]!.text);
  await s.click("[data-askcard] [data-answer=yes]");
  await s.waitFor("[data-asklinks] code");
  await s.page.evaluate(`draw("th", [])`);
  assert.match(await s.text("[data-asklinks]"), /ann@example\.com is invited/, "still there when the chat is drawn again without the request");
  await s.click("[data-asklinks] [data-act=copy-code]");
  assert.equal(await s.page.evaluate(`copied`), "https://acme.example/v2/join/tok_1");
  await s.page.evaluate(`draw("th_other", [])`);
  assert.equal(await s.count("[data-asklinks] code"), 0, "not in another chat");
  await s.page.evaluate(`draw("th", [])`);
  await s.click("[data-asklinks] [data-act=invited-done]");
  assert.equal(await s.count("[data-asklinks] code"), 0, "gone after Done");
  assert.deepEqual(s.errors(), []);
  await s.close();
});

const several = `
import { createCards } from "./card.ts";
const w = window;
const root = document.createElement("div");
document.querySelector(".v2").replaceChildren(root);
const done = new Set();
const ctx = { now: () => 0, later: () => () => undefined, data: {
  get: async (name, i) => ({ title: "Send " + (i.id ?? i.taskId) + "?", blocks: [], digest: "d", closed: done.has(i.id ?? i.taskId) }), watch: () => () => undefined,
  act: async () => ({}),
} };
const cards = createCards(root, () => ctx);
const asks = [1, 2, 3].map((n) => ({ k: "ask", id: "m" + n, by: "agt_a", question: "Question " + n + "?", what: "", task: "tk_" + n, yes: "Allow", no: "Deny" }));
w.draw = () => {
  root.innerHTML = "<div class=\\"at thr\\"><div data-askgroup>" + asks.map((a) => "<div data-askcard=\\"" + a.id + "\\"></div>").join("") + "</div></div>";
  cards.draw("th", asks, "usr_me", {});
};
w.draw();
`;

test("on the phone several requests show one at a time, with arrows and a count, also after the chat is drawn again", async () => {
  const s = await openSurface("room", { view: "room", id: "c:th_key", size: { width: 390, height: 800 } });
  const { outputFiles } = await build({ stdin: { contents: several, resolveDir: import.meta.dirname, loader: "js" }, bundle: true, write: false, format: "iife" });
  await s.page.evaluate(outputFiles[0]!.text);
  await s.waitFor("[data-askgroup] .rm-asknav");
  const seen = (): Promise<string> =>
    s.page.evaluate(() => {
      const cards = [...document.querySelectorAll("[data-askgroup] .askc")].filter((e) => e.getClientRects().length > 0);
      return `${cards.length}: ${cards[0]?.closest("[data-askcard]")?.getAttribute("data-askcard")} (${document.querySelector("[data-askgroup] .rm-asknav .n")?.textContent})`;
    });
  assert.equal(await seen(), "1: m1 (1 of 3)");
  await s.click("#rm-asknext");
  assert.equal(await seen(), "1: m2 (2 of 3)");
  await s.page.evaluate(`draw()`);
  assert.equal(await seen(), "1: m2 (2 of 3)", "it stays where the person was");
  await s.click("#rm-askprev");
  await s.click("#rm-askprev");
  assert.equal(await seen(), "1: m3 (3 of 3)", "it goes round");
  assert.ok(await s.page.evaluate(() => document.querySelector("#rm-askprev")!.getBoundingClientRect().height >= 44), "a finger can hit the arrow");
  assert.deepEqual(s.errors(), []);
  await s.close();
});

const worded = `
import { createCards } from "./card.ts";
const root = document.createElement("div");
document.querySelector(".v2").replaceChildren(root);
const ask = { k: "ask", id: "q1", by: "agt_a", question: "Which day?", what: "", yes: "", no: "", q: { mode: "single", other: true, options: [{ key: "a", label: "Monday" }] } };
const cards = createCards(root, () => ({ now: () => 0, later: () => () => undefined, data: { get: async () => ({}), watch: () => () => undefined, act: async () => ({}) } }));
window.draw = (boxed) => {
  root.innerHTML = "<div class='at thr'><div data-askcard='q1'></div></div>";
  cards.draw("th", [ask], "usr_me", {}, boxed);
};
`;

test("on the phone a question the message box answers has no field of its own", async () => {
  const s = await openSurface("room", { view: "room", id: "c:th_key", size: { width: 390, height: 800 } });
  const { outputFiles } = await build({ stdin: { contents: worded, resolveDir: import.meta.dirname, loader: "js" }, bundle: true, write: false, format: "iife" });
  await s.page.evaluate(outputFiles[0]!.text);
  await s.page.evaluate(`draw("q1")`);
  await s.waitFor("[data-askcard] .qopt");
  assert.equal(await s.count("[data-askcard] input.qown"), 0, "the message box is where their own words go");
  await s.page.evaluate(`draw(undefined)`);
  assert.equal(await s.count("[data-askcard] input.qown"), 1, "where the box does not answer it, the card still takes words");
  await s.close();
});

const named = `
import { createCards } from "./card.ts";
const root = document.createElement("div");
document.querySelector(".v2").replaceChildren(root);
const blocks = [{ type: "doc_excerpt", v: 1, data: { act: "send", cap: "mail.send", input: { mailboxId: "mbx_1", to: [{ name: "Dana Kim", address: "dana@fox.test" }], subject: "The price", text: "Hi Dana" } } }];
const ctx = { now: () => 0, later: () => () => undefined, data: { get: async () => ({ title: "Send", blocks, digest: "d1", closed: false }), watch: () => () => undefined, act: async () => ({}) } };
const cards = createCards(root, () => ctx);
root.innerHTML = "<div class=\\"at thr\\"><div data-askcard=\\"m1\\"></div></div>";
cards.draw("th", [{ k: "ask", id: "m1", by: "agt_a", question: "Send?", what: "", task: "tk_1", yes: "Allow", no: "Deny" }], "usr_me", { agt_a: "Ivan’s Assistant", usr_me: "Ivan Ivers" });
`;

test("on the phone a request says the whole name of the agent that asks", async () => {
  const s = await openSurface("room", { view: "room", id: "c:th_key", size: { width: 390, height: 800 } });
  const { outputFiles } = await build({ stdin: { contents: named, resolveDir: import.meta.dirname, loader: "js" }, bundle: true, write: false, format: "iife" });
  await s.page.evaluate(outputFiles[0]!.text);
  await s.waitFor("[data-askcard] .askc .askwords");
  await s.page.waitForFunction(() => /dana@fox/.test(document.querySelector("[data-askcard] .askc b")?.textContent ?? ""));
  assert.equal(await s.text("[data-askcard] .askc b"), "Let Ivan’s Assistant email dana@fox.test?");
  assert.deepEqual(s.errors(), []);
  await s.close();
});
