// The cross on a question card, pressed on a phone and on a wide screen: the card is put away, nothing is answered.
import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { closeBrowser, openSurface } from "../harness/browser.ts";

test.after(closeBrowser);

const page = `
import { createCards } from "./card.ts";
import { questionMessage } from "./question.ts";
const w = window;
const root = document.createElement("div");
document.querySelector(".v2").replaceChildren(root);
w.acts = [];
let away = false;
const ctx = { now: () => 0, later: () => () => undefined, data: {
  get: async () => null, watch: () => () => undefined,
  act: async (name, i) => { w.acts.push([name, i.thread, i.block]); away = true; return { ok: true }; },
} };
const cards = createCards(root, () => ctx);
const block = () => ({ id: "b1", state: away ? "done" : "waiting", data: { mode: "single", prompt: "Which of these two directions should the home page take for the spring sale?", allowOther: true, options: [{ key: "a", label: "Snow" }, { key: "b", label: "Evening" }], ...(away ? { withdrawn: true, putAway: true } : {}) } });
w.draw = () => {
  const ask = questionMessage(block(), { id: "m", day: "", at: "" }, "agt_a");
  root.innerHTML = "<div class=\\"at thr\\"><div data-askcard=\\"q:b1\\"></div></div>";
  cards.draw("th", [ask], "usr_me", {});
};
w.draw();
`;

for (const [name, width, theme] of [["phone", 390, "light"], ["phone", 390, "dark"], ["wide", 1280, "light"], ["wide", 1280, "dark"]] as const)
  test(`the cross puts a question card away, ${name} ${theme}`, async () => {
    const s = await openSurface("room", { view: "room", id: "c:th_key", size: { width, height: 800 }, theme });
    const { outputFiles } = await build({ stdin: { contents: page, resolveDir: import.meta.dirname, loader: "js" }, bundle: true, write: false, format: "iife" });
    await s.page.evaluate(outputFiles[0]!.text);
    await s.waitFor("[data-askcard] .qaway");
    if (process.env["SHOTS"]) await s.page.screenshot({ path: `${process.env["SHOTS"]}/away-${name}-${theme}.png` });
    // the cross stands clear of the question's own words
    const clash = await s.page.evaluate(() => {
      const x = document.querySelector("[data-askcard] .qaway")!.getBoundingClientRect();
      return [...document.querySelectorAll("[data-askcard] .qbody b, [data-askcard] .askby, [data-askcard] .qopt")].some((e) => {
        const range = document.createRange();
        range.selectNodeContents(e);
        return [...range.getClientRects()].some((r) => r.right > x.left && r.left < x.right && r.bottom > x.top && r.top < x.bottom);
      });
    });
    assert.equal(clash, false);
    await s.click("[data-askcard] .qaway");
    assert.deepEqual(await s.page.evaluate(`acts`), [["room.question.put_away", "th", "b1"]]);
    assert.deepEqual(s.errors(), []);
    await s.close();
  });
