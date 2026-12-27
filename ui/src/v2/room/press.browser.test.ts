// The room while words arrive, in a real browser: a press of a normal length still lands, and a person who scrolled up stays where they are.
// Playwright click() is too short to see either: these hold the button and let the chat redraw under it.
// @reads /ui/src/v2/room/index.ts
// @reads /ui/src/v2/morph.ts
import test from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";
import type { Opened } from "../harness/browser.ts";

test.after(closeBrowser);

interface Mouse {
  move(x: number, y: number): Promise<void>;
  down(): Promise<void>;
  up(): Promise<void>;
  wheel(x: number, y: number): Promise<void>;
}
const mouse = (s: Opened): Mouse => (s.page as unknown as { mouse: Mouse }).mouse;
const middle = (s: Opened, sel: string): Promise<{ x: number; y: number }> =>
  s.page.evaluate(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
const said = (s: Opened, words: string): Promise<unknown> => s.page.waitForSelector(`:text("${words}")`);
const open = async (height = 760): Promise<Opened> => {
  const s = await openSurface("room", { size: { width: 900, height } });
  await s.waitFor(".rm-comp .field");
  return s;
};

test("a button held while the chat redraws still does its job", async () => {
  const s = await open();
  const at = await middle(s, ".rm-comp .ai-btn");
  await mouse(s).move(at.x, at.y);
  await mouse(s).down();
  await s.say("a new message arrives");
  await said(s, "a new message arrives");
  await mouse(s).up();
  assert.equal(await s.count(".rm-pop"), 1);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("scrolled up a little, new words do not pull the reader back down; at the end, they follow", async () => {
  const s = await open(420);
  const scrolled = (): Promise<{ top: number; left: number }> =>
    s.page.evaluate(`(() => { const e = document.querySelector("#rm-scroll"); return { top: e.scrollTop, left: e.scrollHeight - e.scrollTop - e.clientHeight }; })()`);
  for (let i = 0; i < 4; i++) await s.say("line " + i);
  await said(s, "line 3");
  const end = await middle(s, "#rm-scroll");
  await mouse(s).move(end.x, end.y);
  await mouse(s).wheel(0, 4000);
  await s.page.waitForFunction(() => {
    const e = document.querySelector("#rm-scroll") as HTMLElement;
    return e.scrollHeight - e.scrollTop - e.clientHeight < 2;
  });
  await s.say("one more");
  await said(s, "one more");
  assert.ok((await scrolled()).left < 2, "starts at the end");
  const at = await middle(s, "#rm-scroll");
  await mouse(s).move(at.x, at.y);
  await mouse(s).wheel(0, -30);
  await s.page.waitForFunction(() => {
    const e = document.querySelector("#rm-scroll") as HTMLElement;
    return e.scrollHeight - e.scrollTop - e.clientHeight >= 25;
  });
  const before = (await scrolled()).top;
  await s.say("more words");
  await said(s, "more words");
  assert.equal((await scrolled()).top, before, "stays where the reader is");
  await mouse(s).wheel(0, 4000);
  await s.page.waitForFunction(() => {
    const e = document.querySelector("#rm-scroll") as HTMLElement;
    return e.scrollHeight - e.scrollTop - e.clientHeight < 2;
  });
  await s.say("and more");
  await said(s, "and more");
  assert.ok((await scrolled()).left < 2, "follows again");
  await s.close();
});

test("scrolled up, what you send yourself brings you down to it", async () => {
  const s = await open(420);
  for (let i = 0; i < 4; i++) await s.say("line " + i);
  await said(s, "line 3");
  const at = await middle(s, "#rm-scroll");
  await mouse(s).move(at.x, at.y);
  await mouse(s).wheel(0, -4000);
  await s.page.waitForFunction(() => (document.querySelector("#rm-scroll") as HTMLElement).scrollTop === 0);
  await s.fill("#rm-field", "my own words");
  assert.equal(await s.page.evaluate(() => (document.querySelector("#rm-scroll") as HTMLElement).scrollTop), 0, "typing leaves the reader where they are");
  await s.page.keyboard.press("Enter");
  await said(s, "my own words");
  const left = await s.page.evaluate(() => { const e = document.querySelector("#rm-scroll") as HTMLElement; return e.scrollHeight - e.scrollTop - e.clientHeight; });
  assert.ok(left < 2, "at the end, where the words are: " + left);
  await s.close();
});

test("a long model list stays inside the window and scrolls", async () => {
  for (const height of [760, 440]) {
    const s = await open(height);
    await s.click(".rm-comp .ai-btn");
    await s.waitFor(".rm-pop .opt");
    const got = await s.page.evaluate<{ top: number; bottom: number; scrolls: boolean }>(`(() => {
      const pop = document.querySelector(".rm-pop"), one = pop.querySelector(".opt");
      for (let i = 0; i < 60; i++) pop.appendChild(one.cloneNode(true));
      const r = pop.getBoundingClientRect();
      pop.scrollTop = 10000;
      return { top: r.top, bottom: r.bottom, scrolls: pop.scrollTop > 0 };
    })()`);
    assert.ok(got.top >= 0, "the first model can be reached at " + height + ", top " + got.top);
    assert.ok(got.bottom <= height && got.scrolls, JSON.stringify(got));
    await s.close();
  }
});
