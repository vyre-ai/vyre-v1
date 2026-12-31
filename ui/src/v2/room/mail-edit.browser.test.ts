// A held mail is changed in its card: what is typed survives the chat being drawn again, is saved before the yes, and the yes is for the saved words.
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
w.acts = [];
let input = { mailboxId: "mbx_1", to: [{ address: "maya@lind.example", name: "Maya Lind" }], subject: "New prices", text: "Hi Maya,\\n\\nOur prices: https://acme.example/p" };
let digest = "d1";
const hold = () => ({ title: "Send?", assigned: "usr_me", closed: false, digest, blocks: [{ type: "diff", data: { cap: "mail.send", act: "send", holdId: "hld_1", input, outward: { channel: "email", to: [{ kind: "address", address: input.to[0].address }], subject: input.subject, body: input.text } } }] });
w.t = 0;
const ctx = { now: () => w.t, later: () => () => undefined, data: {
  get: async () => hold(), watch: () => () => undefined,
  act: async (name, i) => {
    w.acts.push([name, i]);
    if (name === "room.hold.edit") {
      input = { ...input, ...(i.to ? { to: i.to.map((address) => ({ address })) } : {}), ...(i.cc ? { cc: i.cc.map((address) => ({ address })) } : {}), ...(i.subject !== undefined ? { subject: i.subject } : {}), ...(i.html ? { html: i.html, text: i.body } : {}) };
      digest = "d2";
    }
    return { ok: true };
  },
} };
const cards = createCards(root, () => ctx);
const ask = { k: "ask", id: "ask:tk_1", by: "agt_a", question: "Send?", what: "", task: "tk_1", yes: "Send", no: "Don\x27t send" };
w.draw = () => {
  if (!root.firstChild) root.innerHTML = "<div class=\\"at thr\\"><div data-askcard=\\"ask:tk_1\\"></div></div>";
  cards.draw("th", [ask], "usr_me", {});
};
w.draw();
`;

async function open() {
  const s = await openSurface("room", { view: "room", id: "c:th_key" });
  const { outputFiles } = await build({ stdin: { contents: page, resolveDir: import.meta.dirname, loader: "js" }, bundle: true, write: false, format: "iife" });
  await s.page.evaluate(outputFiles[0]!.text);
  await s.waitFor("[data-ed] .tx");
  // long after the card came: from here a press is held only if the card says something new
  await s.page.evaluate(`t = 10000`);
  return s;
}
const acts = (s: Awaited<ReturnType<typeof open>>): Promise<[string, Record<string, unknown>][]> => s.page.evaluate(`acts`);

test("sent as it was held, nothing is rewritten", async () => {
  const s = await open();
  assert.equal(await s.page.locator("[data-field=to]").inputValue(), "maya@lind.example");
  assert.match(await s.text("[data-ed] .tx"), /Hi Maya,.*Our prices: https:\/\/acme\.example\/p/s);
  await s.click("[data-answer=yes]");
  await s.page.waitForFunction(`acts.length === 1`, undefined, { timeout: 5000 }).catch(async () => assert.fail(JSON.stringify(await acts(s)) + await s.text("[data-askcard]")));
  assert.deepEqual((await acts(s))[0], ["room.answer", { thread: "th", ask: "ask:tk_1", answer: "yes", digest: "d1" }]);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("what is typed stays when the card is drawn again, is saved first, and the yes is for the saved words", async () => {
  const s = await open();
  await s.page.locator("[data-field=subject]").fill("Prices from January");
  await s.page.locator("[data-ed] .tx p").first().click();
  await s.page.keyboard.press("End");
  await s.page.keyboard.type(" and hello");
  await s.page.evaluate(`draw()`);
  assert.match(await s.text("[data-ed] .tx"), /Hi Maya, and hello/);
  assert.equal(await s.page.locator("[data-field=subject]").inputValue(), "Prices from January");
  assert.equal(await s.page.locator("[data-answer=yes]").isVisible(), true, "typing does not hide Send");
  await s.click("[data-answer=yes]");
  await s.page.waitForFunction(`acts.length === 2`, undefined, { timeout: 5000 }).catch(async () => assert.fail(JSON.stringify(await acts(s)) + await s.text("[data-askcard]")));
  const [edit, yes] = await acts(s);
  assert.equal(edit![0], "room.hold.edit");
  assert.deepEqual(Object.keys(edit![1]).sort(), ["body", "holdId", "html", "subject", "task"]);
  assert.match(String(edit![1]["html"]), /^<p>Hi Maya, and hello<\/p>/);
  assert.deepEqual(yes, ["room.answer", { thread: "th", ask: "ask:tk_1", answer: "yes", digest: "d2" }]);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("a pasted page comes in as words only", async () => {
  const s = await open();
  await s.page.locator("[data-ed] .tx p").first().click();
  await s.page.evaluate(`{
    const data = new DataTransfer();
    data.setData("text/html", "<img src=x onerror=window.hit=1><b>loud</b>");
    data.setData("text/plain", "plain words");
    document.querySelector("[data-ed] .tx").dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }`);
  assert.match(await s.text("[data-ed] .tx"), /plain words/);
  assert.equal(await s.count("[data-ed] .tx img, [data-ed] .tx b"), 0);
  await s.close();
});

test("a mail with nobody on Cc can be given one, and the field stays when the card is drawn again", async () => {
  const s = await open();
  const shown = (): Promise<boolean[]> => s.page.evaluate(`["[data-field=cc]", "[data-addcc]"].map((q) => document.querySelector(q).offsetParent !== null)`);
  assert.deepEqual(await shown(), [false, true]);
  await s.click("[data-addcc]");
  await s.page.evaluate(`draw()`);
  assert.deepEqual(await shown(), [true, false]);
  await s.fill("[data-field=cc]", "sam@lind.example");
  await s.click("[data-answer=yes]");
  await s.page.evaluate(`new Promise((done) => { const look = () => acts.length === 2 ? done(1) : setTimeout(look, 20); look(); })`);
  assert.deepEqual((await acts(s))[0]![1]["cc"], ["sam@lind.example"]);
  assert.deepEqual(s.errors(), []);
  await s.close();
});
