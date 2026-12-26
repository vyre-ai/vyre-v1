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
  await s.click("[data-askcard] .do");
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
