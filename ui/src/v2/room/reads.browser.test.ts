// Nobody can press Allow before all they allow has been in sight: in a real browser, on a phone and on a computer. A folded card offers "Show all" in its place; a long one scrolls inside, with the buttons in sight and Allow off until the end is reached.
// @reads /ui/src/v2/room/room.css
import test, { describe } from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";
import type { Opened } from "../harness/browser.ts";

test.after(closeBrowser);

const PHONE = { width: 390, height: 844 };
const SIZES = [PHONE, { width: 1000, height: 700 }, { width: 1440, height: 900 }];

interface Card { off: boolean; scrolls: boolean; yes: boolean; more: boolean; clipped: string[]; yesAfterText: boolean; yesInSight: boolean; endInSight: boolean; inRoom: boolean; boxInSight: boolean }

/** What the card shows, measured: the boxes that hide part of their own text, and where the button stands. */
const card = (s: Opened): Promise<Card> =>
  s.page.evaluate(() => {
    const c = document.querySelector<HTMLElement>(".rm-asks")!;
    const at = c.getBoundingClientRect();
    const inSight = (e: Element): boolean => { const r = e.getBoundingClientRect(); return r.bottom <= Math.min(at.bottom, innerHeight) + 1 && r.top >= Math.max(at.top, 0) - 1; };
    const texts = Array.from(c.querySelectorAll(".ht, .plan, .dl, .hold") as ArrayLike<HTMLElement>);
    const yes = c.querySelector<HTMLElement>('[data-act="answer"][data-answer="yes"]');
    const last = texts.reduce((n, e) => Math.max(n, e.getBoundingClientRect().bottom), 0);
    const words = c.querySelector<HTMLElement>(".rm-ask.open .askwords") ?? c.querySelector<HTMLElement>(".askwords");
    return {
      off: !!yes?.hidden,
      // 8 px is the room read-gate.ts gives: less than a line
      scrolls: !!words && words.scrollHeight > words.clientHeight + 8,
      yes: !!yes,
      more: !!c.querySelector('[data-act="unfold"]'),
      clipped: texts.filter((e) => e.scrollHeight > e.clientHeight + 1).map((e) => e.className),
      yesAfterText: Array.from(c.querySelectorAll(".prb button") as ArrayLike<HTMLElement>).every((b) => b.hidden || !!b.closest("details:not([open])") || !b.getClientRects().length || b.getBoundingClientRect().top >= (words?.getBoundingClientRect().bottom ?? last) - 1),
      yesInSight: Array.from(c.querySelectorAll('[data-answer="yes"], [data-readon]') as ArrayLike<HTMLElement>).some((b) => !b.hidden && b.getClientRects().length > 0 && inSight(b)),
      endInSight: last <= Math.min(at.bottom, innerHeight) + 1,
      inRoom: at.top >= 0 && at.bottom <= innerHeight,
      boxInSight: document.querySelector("#rm-field")!.getBoundingClientRect().bottom <= innerHeight,
    };
  });

// Four screens side by side: one after another they take longer than one test file may.
describe("every kind of request on every width", { concurrency: 4 }, () => {
  for (const size of SIZES)
    for (const name of ["almost", "lines", "page", "copies", "longpage", "long", "plan", "project"])
      test(`${name}, ${size.width} wide: no text is out of sight beside Allow`, async () => {
        const s = await openSurface("room", { view: "room", id: "c:th_hold_" + name, size });
        await s.waitFor(".askc .prb");
        await s.waitFor(name === "plan" ? ".askc .plan" : ".askc .hold");
        const first = await card(s);
        assert.deepEqual(first.clipped, [], "no box hides part of its text");
        assert.equal(first.yes, !first.more, "Allow, or Show all in its place");
        if (name === "long" || name === "longpage" || name === "copies") {
          assert.ok(first.more, "what is folded says so");
          await s.click('.askc [data-act="unfold"]');
          await s.waitFor('.askc .prb button.do:not([hidden]):not([data-act="unfold"])');
        }
        const open = await card(s);
        assert.deepEqual(open.clipped, []);
        assert.ok(open.yesAfterText, "the buttons stand below the words");
        assert.ok(open.inRoom && open.boxInSight, "the card and the writing box stay on the screen");
        assert.ok(open.yesInSight, "Allow, or Read to the end, and Deny stay in sight, however long the words are");
        assert.equal(open.off, open.scrolls, "Allow is off exactly while words are still below");
        if (name === "long") {
          assert.ok(open.scrolls, "longer than the card: the words scroll inside it");
          assert.equal(await s.page.evaluate(() => document.querySelector<HTMLButtonElement>('[data-answer="no"]')!.disabled), false, "Deny always works");
        }
        for (let i = 0; i < 40 && (await card(s)).off; i++) await s.click(".askc [data-readon]");
        await s.click('.askc [data-answer="yes"]');
        assert.deepEqual(s.errors(), []);
        await s.close();
      });
});

test("a long request keeps its place when the chat is drawn again, and three at once leave the writing box on the screen", async () => {
  const s = await openSurface("room", { view: "room", id: "c:th_hold_three", size: { width: PHONE.width, height: 600 } });
  await s.waitFor(".rm-asknav");
  assert.ok((await card(s)).boxInSight);
  // three wait, one is shown: the next one is moved to and read further down
  await s.click("#rm-asknext");
  await s.waitFor(".rm-ask:nth-child(3).open .hold");
  const down = await s.page.evaluate(() => { const w = document.querySelector<HTMLElement>(".rm-ask.open .askwords")!; w.scrollTop = 20; return w.scrollTop; });
  assert.ok(down > 0, "its words are longer than the card");
  await s.fill("#rm-field", "One moment");
  assert.equal(await s.page.evaluate(() => document.querySelector<HTMLElement>(".rm-ask.open .askwords")!.scrollTop), down);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("pressing Allow twice does not answer the next request, which has only just slid into view", async () => {
  const s = await openSurface("room", { view: "room", id: "c:th_hold_three", size: { width: 1440, height: 1300 } });
  await s.waitFor(".rm-asknav");
  const answers = async (): Promise<number> => (await s.calls()).filter((c) => JSON.stringify(c).includes('"room.answer"')).length;
  const yes = '.rm-ask.open .prb button.do:not([hidden])[data-answer="yes"]';
  await s.click(yes);
  await s.page.waitForFunction(() => document.querySelector(".rm-asknav .n")?.textContent === "1 of 2");
  await s.advance(400);
  await s.click(yes);
  assert.equal(await answers(), 1, "the second press said nothing");
  await s.advance(600);
  await s.click(yes);
  assert.equal(await answers(), 2, "after a moment it answers as before");
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("a short email is whole on the card, and the newest message moves up when the card under it grows", async () => {
  for (const size of [PHONE, { width: 1440, height: 900 }]) {
    const s = await openSurface("room", { view: "room", id: "c:replies", size });
    await s.waitFor(".askc .hold");
    const first = await card(s);
    assert.equal(first.scrolls, false, `${size.width} wide: the whole email is in the card`);
    assert.equal(first.off, false, "so the button sends, with nothing to read on");
    await s.page.evaluate(() => { document.querySelector<HTMLElement>(".rm-asks > .askc")!.style.paddingBottom = "80px"; });
    await new Promise((r) => setTimeout(r, 500));
    const at = await s.page.evaluate(() => { const sc = document.querySelector("#rm-scroll")!; return [Math.round(sc.scrollHeight - sc.scrollTop - sc.clientHeight), sc.clientHeight, sc.scrollHeight]; });
    assert.ok(at[0]! < 2, `${size.width}: the list stands at its end, ${at}`);
    assert.deepEqual(s.errors(), []);
    await s.close();
  }
});
