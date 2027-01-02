// The slim ask bar in a real browser: holding it to the end is the yes, letting go is nothing, and a no can be taken back.
// @reads /ui/src/v2/room/ask-bar.css
import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import { closeBrowser, openSurface } from "../harness/browser.ts";
import type { Opened } from "../harness/browser.ts";

test.after(closeBrowser);

const BAR = ".askbar[data-ms]";
const ARMED_MS = 700;
const answers = async (s: Opened): Promise<unknown[]> => (await s.calls()).filter((c) => c.name === "room.answer").map((c) => (c.input as { answer: string }).answer);
const wait = (s: Opened, ms: number): Promise<void> => s.page.waitForTimeout(ms);

async function open(name: string): Promise<Opened> {
  const s = await openSurface("room", { view: "room", id: "c:th_hold_" + name });
  await s.waitFor(`${BAR} .press`);
  await s.advance(ARMED_MS);
  return s;
}

test("holding Space to the end says yes once; letting go early says nothing", async () => {
  const s = await open("bar");
  assert.equal(await s.count(".rm-asks .askc"), 0, "the bar stands in place of the card");
  await s.page.keyboard.down("Space");
  await s.waitFor(".askbar.holding");
  await wait(s, 300);
  await s.page.keyboard.up("Space");
  assert.equal(await s.count(".askbar.holding"), 0);
  assert.deepEqual(await answers(s), []);

  await s.page.keyboard.down("Space");
  await wait(s, 4000);
  assert.deepEqual(await answers(s), [], "four seconds are not enough of five");
  await s.page.waitForFunction(() => !document.querySelector(".askbar"));
  await s.page.keyboard.up("Space");
  assert.deepEqual(await answers(s), ["yes"]);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("the mouse holds it too, and leaving the bar lets go", async () => {
  const s = await open("bar");
  const box = (await s.page.locator(BAR).boundingBox())!;
  await s.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await s.page.mouse.down();
  await s.waitFor(".askbar.holding");
  await s.page.mouse.move(box.x + box.width / 2, box.y - 80);
  assert.equal(await s.count(".askbar.holding"), 0);
  await s.page.mouse.up();
  assert.deepEqual(await answers(s), []);
  await s.close();
});

test("in the message box, Space holds the bar while the box is empty and writes a space once it has words", async () => {
  const s = await open("bar");
  const words = (): Promise<string> => s.page.evaluate(() => document.querySelector<HTMLTextAreaElement>("#rm-field")!.value);
  await s.click("#rm-field");
  await s.page.keyboard.down("Space");
  await s.waitFor(".askbar.holding");
  await s.page.keyboard.up("Space");
  assert.equal(await words(), "");
  await s.page.keyboard.type("not yet");
  assert.equal(await s.count(".askbar.holding"), 0);
  assert.equal(await words(), "not yet");
  await s.close();
});

test("a no can be taken back, and is sent only after that", async () => {
  const s = await open("bar");
  await s.click('.askbar [data-act="askno"]');
  await s.waitFor(".askbar.refused");
  await s.click('[data-act="askundo"]');
  assert.equal(await s.count(".askbar.refused"), 1, "the second press of a double click is not an undo");
  await s.advance(600);
  await s.click('[data-act="askundo"]');
  await s.waitFor(BAR);
  await s.advance(5000);
  assert.deepEqual(await answers(s), [], "taken back");

  await s.click('.askbar [data-act="askno"]');
  await s.waitFor(".askbar.refused");
  assert.deepEqual(await answers(s), []);
  await s.advance(4100);
  await s.page.waitForFunction(() => !document.querySelector(".askbar"));
  assert.deepEqual(await answers(s), ["no"]);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("the cross and Escape put the bar away without an answer, and one press brings it back", async () => {
  const s = await open("bar");
  const gone = (): Promise<unknown> => s.page.waitForFunction(() => !document.querySelector(".askbar"));
  await s.click('.askbar [data-act="qaway"]');
  await gone();
  await s.click('[data-act="qaback"]');
  await s.waitFor(BAR);

  await s.click("#rm-field");
  await s.page.keyboard.type("wait");
  await s.page.keyboard.press("Escape");
  await s.advance(5000);
  assert.equal(await s.count(BAR), 1, "words being written keep it in front");
  for (let i = 0; i < 4; i++) await s.page.keyboard.press("Backspace");
  await s.page.keyboard.press("Escape");
  await gone();
  await s.advance(5000);
  assert.deepEqual(await answers(s), []);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("a delete is held five seconds like anything else unless the person set more, and two bars show one at a time", async () => {
  const s = await open("bars");
  const seen = (): Promise<string[]> => s.page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".askbar[data-ms]")].filter((b) => b.getClientRects().length).map((b) => `${b.dataset["ms"]} ${b.querySelector(".tx b")!.textContent}`));
  assert.deepEqual(await seen(), ["5000 Delete the file \u201cold-list.csv\u201d"]);
  await s.click("#rm-asknext");
  await s.waitFor(".rm-ask:nth-child(3).open");
  assert.deepEqual(await seen(), ["5000 Delete the folder \u201cOld clinics\u201d for good"]);
  await s.close();
});

// the listener alone, with a short hold and its own clock
const page = `
import { askHold } from "./ask-hold.ts";
const root = document.createElement("div");
document.body.replaceChildren(root);
root.innerHTML = '<div class="askbar" data-bar="a" data-ms="300" aria-label="Make a folder"><button data-holdkey>Hold</button></div>';
window.t = 0; window.yes = []; window.menu = false;
window.hold = askHold(root, { now: () => window.t, busy: () => window.menu, yes: (id) => window.yes.push(id) });
window.hold.check();
window.bar = root.firstElementChild;
`;

test("a hold counts only on words that stood still, with nothing in front, and a screen reader's one press runs by itself", async () => {
  const { outputFiles } = await build({ stdin: { contents: page, resolveDir: import.meta.dirname, loader: "js" }, bundle: true, write: false, format: "iife" });
  const s = await openSurface("room", { view: "room", id: "c:th_hold_bar" });
  await s.page.evaluate(outputFiles[0]!.text);
  const run = (js: string): Promise<unknown> => s.page.evaluate(js);
  const held = async (ms = 700): Promise<unknown> => {
    await s.page.keyboard.down("Space");
    await wait(s, ms);
    await s.page.keyboard.up("Space");
    return run("window.yes.length");
  };
  assert.equal(await held(), 0, "a bar that just came takes no press");
  await run("window.t = 700; window.menu = true");
  assert.equal(await held(), 0, "a menu is in front");
  await run("window.menu = false");

  await s.page.keyboard.down("Space");
  await wait(s, 100);
  await run("window.bar.setAttribute('aria-label', 'Delete every folder'); window.hold.check()");
  await wait(s, 600);
  await s.page.keyboard.up("Space");
  assert.equal(await run("window.yes.length"), 0, "the words changed under the finger");

  await run("window.t = 1400");
  assert.equal(await held(), 1);
  assert.equal(await held(), 1, "no second yes for the same request");

  // each of these ends a hold on its way, on words that stood still
  const during = async (why: string, js: string, after = ""): Promise<void> => {
    await run("window.t += 5000");
    await s.page.keyboard.down("Space");
    await wait(s, 100);
    assert.equal(await run("window.bar.classList.contains('holding')"), true, why);
    await run(js);
    await wait(s, 600);
    // the key is still down and repeats: that starts nothing
    await s.page.keyboard.down("Space");
    await wait(s, 500);
    assert.equal(await run("window.yes.length"), 1, why);
    await s.page.keyboard.up("Space");
    if (after) await run(after);
  };
  await during("the window lost the focus", "window.dispatchEvent(new Event('blur'))");
  await during("the tab was hidden", "Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange'))", "delete document.hidden");
  await during("another request took its place", "window.bar.dataset.bar = 'b'", "window.bar.dataset.bar = 'a'; window.hold.check()");
  const cover = "window.over = document.body.appendChild(document.createElement('div')); window.over.style.cssText = 'position:fixed;inset:0;z-index:9'";
  await during("something came in front", cover);
  await run("window.t += 5000");
  assert.equal(await held(), 1, "it is still covered");
  await run("window.over.remove()");

  await run("window.t += 9000; window.bar.querySelector('button').click()");
  await wait(s, 700);
  assert.equal(await run("window.yes.length"), 2);
  await s.close();
});
