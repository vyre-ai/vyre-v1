// The phone's card for a thread's question: the small link opens the thread and answers nothing; a choice is answered in the thread.
import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { closeBrowser, openSurface } from "../harness/browser.ts";

test.after(closeBrowser);

const page = `
import { createCards } from "./card.ts";
const w = window;
w.opened = []; w.acts = [];
const root = document.createElement("div");
document.querySelector(".v2").replaceChildren(root);
const ctx = { now: () => 0, later: () => () => undefined, onOpen: (o) => w.opened.push(o), data: { get: async () => null, watch: () => () => undefined, act: async (name, input) => (w.acts.push([name, input.thread, input.block]), {}) } };
const ask = { k: "ask", id: "q:blk_q", by: "agt_a", question: "Which light?", what: "", yes: "", no: "", in: "th_job", q: { block: "blk_q", mode: "single", options: [{ key: "a", label: "Green" }], other: false } };
root.innerHTML = "<div class=\\"at thr\\"><div data-askcard=\\"q:blk_q\\"></div></div>";
createCards(root, () => ctx).draw("th_main", [ask], "usr_me", {});
`;

test("on the phone the link opens the thread, and a choice answers the thread's question", async () => {
  const s = await openSurface("room", { view: "room", id: "c:th_key" });
  const { outputFiles } = await build({ stdin: { contents: page, resolveDir: import.meta.dirname, loader: "js" }, bundle: true, write: false, format: "iife" });
  await s.page.evaluate(outputFiles[0]!.text);
  await s.click("[data-askcard] [data-act=thread]");
  assert.deepEqual(await s.page.evaluate(`[opened, acts]`), [[{ kind: "chat", id: "th_job" }], []]);
  await s.click("[data-askcard] [data-act=qpick]");
  assert.deepEqual(await s.page.evaluate(`acts`), [["room.answer.question", "th_job", "blk_q"]]);
  assert.deepEqual(s.errors(), []);
});
