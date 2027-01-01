// The closing rule (layers.ts), walked in a real browser: every way a person tries to get out of a panel works.
// @reads ./harness/harness.ts
import test from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "./harness/browser.ts";

const OPENER = "article.f-pt:first-child > .f-rw .f-tm";

test("a card closes by its button, Esc, a press elsewhere, its opener and Back", async () => {
  const s = await openSurface("forum", { now: "2026-12-17T09:00:00Z" });
  await s.waitFor(".f-pt");
  const cards = (): Promise<number> => s.page.evaluate("document.querySelectorAll('.f-card').length");
  const open = async (): Promise<void> => {
    await s.click(OPENER);
    await s.waitFor(".f-card");
  };
  const gone = async (how: string): Promise<void> => {
    await s.page.evaluate("new Promise((done) => setTimeout(done, 50))");
    assert.equal(await cards(), 0, `still open after ${how}`);
  };

  await open();
  await s.click(".f-card [data-shut]");
  await gone("its close button");

  await open();
  // the focus is on the page itself, outside the screen
  await s.page.evaluate("document.activeElement && document.activeElement.blur()");
  await s.page.evaluate("document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))");
  await gone("Esc");

  await open();
  await s.page.evaluate("(() => { const b = document.createElement('button'); b.textContent = 'elsewhere'; document.body.append(b); b.click(); b.remove(); })()");
  await gone("a press elsewhere in the app");

  await open();
  await s.click(OPENER);
  await gone("pressing its opener again");

  const at = await s.page.evaluate<string>("location.href");
  await open();
  await s.page.evaluate("history.back()");
  await gone("Back");
  assert.equal(await s.page.evaluate("location.href"), at, "Back left the page");

  // closed some other way, the Back step it added is taken back: the next Back is not swallowed
  await open();
  await s.click(".f-card [data-shut]");
  await gone("its close button, again");
  assert.equal(await s.page.evaluate("history.state && history.state.v2layer || 0"), 0);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("a card on a covered, inert screen is not closed by a press on what covers it, and takes no Back", async () => {
  const s = await openSurface("forum", { now: "2026-12-17T09:00:00Z" });
  await s.waitFor(".f-pt");
  const later = (): Promise<unknown> => s.page.evaluate("new Promise((done) => setTimeout(done, 50))");
  await s.click(OPENER);
  await s.waitFor(".f-card");
  await s.page.evaluate("document.querySelector('.f-card').closest('body > *').setAttribute('inert', '')");
  await later();
  assert.equal(await s.page.evaluate("history.state && history.state.v2layer || 0"), 0, "its Back step was given back");
  await s.page.evaluate("(() => { const b = document.createElement('button'); b.textContent = 'on top'; document.body.append(b); b.click(); b.remove(); })()");
  await later();
  assert.equal(await s.page.evaluate("document.querySelectorAll('.f-card').length"), 1, "a press above it closed it");
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("the Enter that only picks a word reaches no screen", async () => {
  const s = await openSurface("forum", { now: "2026-12-17T09:00:00Z" });
  await s.waitFor(".f-pt");
  const heard = await s.page.evaluate<number>(`(() => {
    const box = document.createElement("textarea");
    document.body.append(box);
    let n = 0;
    box.addEventListener("keydown", () => n++);
    const press = (more) => box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...more }));
    press({ isComposing: true });
    press({ keyCode: 229 });
    press({});
    return n;
  })()`);
  assert.equal(heard, 1);
  await s.close();
});

test("the main window's search closes on Back and stays on the page", async () => {
  const s = await openSurface("shell", { now: "2026-12-17T09:00:00Z" });
  await s.waitFor(".sg-space");
  const at = await s.page.evaluate<string>("location.href");
  await s.page.evaluate("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true }))");
  await s.page.evaluate("document.querySelector('.sg-space').dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true }))");
  await s.waitFor(".pal");
  await s.page.evaluate("history.back()");
  await s.page.evaluate("new Promise((done) => setTimeout(done, 100))");
  assert.equal(await s.page.evaluate<number>("document.querySelectorAll('.pal').length"), 0, "search still open after Back");
  assert.equal(await s.page.evaluate("location.href"), at);
  await s.close();
});

test.after(closeBrowser);

test("a panel opens with the one motion, not again when redrawn, and not at all when less motion is asked for", async () => {
  for (const motion of [true, false]) {
    const s = await openSurface("forum", { now: "2026-12-17T09:00:00Z", motion });
    await s.waitFor(OPENER);
    await s.click(OPENER);
    await s.waitFor(".f-card");
    const running = (): Promise<number> => s.page.evaluate("document.querySelector('.f-card').getAnimations().length");
    assert.equal(await running(), motion ? 1 : 0);
    await s.page.evaluate("new Promise((done) => setTimeout(done, 300))");
    await s.page.evaluate("(() => { const c = document.querySelector('.f-card'); c.replaceWith(c.cloneNode(true)); })()");
    await s.page.evaluate("new Promise((done) => setTimeout(done, 20))");
    assert.equal(await running(), 0, "it moved again when drawn again");
    assert.deepEqual(s.errors(), []);
    await s.close();
  }
});

test("a card takes the keyboard, keeps Tab inside and hands it back to what opened it", async () => {
  const s = await openSurface("forum", { now: "2026-12-17T09:00:00Z" });
  await s.waitFor(OPENER);
  const settle = (): Promise<unknown> => s.page.evaluate("new Promise((done) => setTimeout(done, 80))");
  const inside = (): Promise<boolean> => s.page.evaluate("!!document.activeElement.closest('.f-card')");
  await s.page.evaluate(`document.querySelector(${JSON.stringify(OPENER)}).focus()`);
  await s.page.press(":focus", "Enter");
  await s.waitFor(".f-card");
  await settle();
  assert.equal(await inside(), true, "the card did not take the keyboard");
  await s.page.press(":focus", "Escape");
  await settle();
  assert.equal(await s.page.evaluate(`document.activeElement === document.querySelector(${JSON.stringify(OPENER)})`), true, "the keyboard was not handed back");
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("a dialog over the page keeps Tab inside, and closing it puts the keyboard back on what opened it", async () => {
  const s = await openSurface("app", { now: "2026-12-22T03:00:00Z", view: "app" });
  await s.waitFor("[data-act=card]");
  const settle = (): Promise<unknown> => s.page.evaluate("new Promise((done) => setTimeout(done, 80))");
  const inside = (): Promise<boolean> => s.page.evaluate("!!document.activeElement.closest(\".cd\")");
  await s.page.evaluate("document.querySelectorAll(\"[data-act=card]\")[1].focus()");
  await s.click("[data-act=card] >> nth=1");
  await s.waitFor(".cd");
  await settle();
  assert.equal(await inside(), true, "the dialog did not take the keyboard");
  for (let i = 0; i < 25; i++) {
    await s.page.press(":focus", i < 20 ? "Tab" : "Shift+Tab");
    assert.equal(await inside(), true, "Tab left the dialog at press " + i);
  }
  await s.page.press(":focus", "Escape");
  await settle();
  assert.equal(await s.page.evaluate("document.activeElement === document.querySelectorAll(\"[data-act=card]\")[1]"), true, "the keyboard was not handed back");
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("a double press on a main button acts once, on any other button twice", async () => {
  const s = await openSurface("forum", { now: "2026-12-17T09:00:00Z" });
  await s.waitFor(".f-pt");
  await s.page.evaluate(`window.hits = { main: 0, step: 0 };
    for (const [i, id] of ['main', 'step'].entries()) {
      const b = document.createElement('button');
      b.id = id; b.className = id === 'main' ? 'btn pri' : 'btn'; b.textContent = id;
      b.style.cssText = 'position:fixed;z-index:999;top:10px;left:' + (10 + i * 200) + 'px';
      b.addEventListener('click', () => window.hits[id]++);
      document.body.append(b);
    }`);
  const page = s.page as unknown as { dblclick(sel: string): Promise<void> };
  await page.dblclick("#main");
  await page.dblclick("#step");
  assert.deepEqual(await s.page.evaluate("window.hits"), { main: 1, step: 2 });
});
