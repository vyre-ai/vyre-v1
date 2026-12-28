// Nobody is offered Allow while part of what they allow is out of sight: in a real browser, on a phone and on a computer, either all of the text stands before the button or "Show all" stands in its place.
// @reads /ui/src/v2/room/room.css
import test, { describe } from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";
import type { Opened } from "../harness/browser.ts";

test.after(closeBrowser);

const PHONE = { width: 390, height: 844 };
const SIZES = [PHONE, { width: 1000, height: 700 }, { width: 1440, height: 900 }];

interface Card { yes: boolean; more: boolean; clipped: string[]; yesAfterText: boolean; yesInSight: boolean; endInSight: boolean; inRoom: boolean; boxInSight: boolean }

/** What the card shows, measured: the boxes that hide part of their own text, and where the button stands. */
const card = (s: Opened): Promise<Card> =>
  s.page.evaluate(() => {
    const c = document.querySelector<HTMLElement>(".rm-asks")!;
    const at = c.getBoundingClientRect();
    const inSight = (e: Element): boolean => { const r = e.getBoundingClientRect(); return r.bottom <= Math.min(at.bottom, innerHeight) + 1 && r.top >= Math.max(at.top, 0) - 1; };
    const texts = [...c.querySelectorAll<HTMLElement>(".ht, .plan, .dl, .hold")];
    const yes = c.querySelector<HTMLElement>('[data-act="answer"][data-answer="yes"]');
    const last = texts.reduce((n, e) => Math.max(n, e.getBoundingClientRect().bottom), 0);
    return {
      yes: !!yes,
      more: !!c.querySelector('[data-act="unfold"]'),
      clipped: texts.filter((e) => e.scrollHeight > e.clientHeight + 1).map((e) => e.className),
      yesAfterText: !yes || yes.getBoundingClientRect().top >= last,
      yesInSight: !!yes && inSight(yes),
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
          await s.waitFor('.askc [data-answer="yes"]');
        }
        const open = await card(s);
        assert.deepEqual(open.clipped, []);
        assert.ok(open.yesAfterText, "Allow stands after the text");
        assert.ok(open.inRoom && open.boxInSight, "the card and the writing box stay on the screen");
        if (name === "long") assert.ok(!open.yesInSight, "a card taller than the screen: Allow comes after its end");
        await s.page.evaluate(() => { const c = document.querySelector<HTMLElement>(".rm-asks")!; c.scrollTop = c.scrollHeight; });
        const end = await card(s);
        assert.ok(end.yesInSight && end.endInSight, "scrolled to its end, Allow can be pressed");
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
  await s.page.evaluate(() => { document.querySelector<HTMLElement>(".rm-asks")!.scrollTop = 40; });
  await s.fill("#rm-field", "One moment");
  assert.equal(await s.page.evaluate(() => document.querySelector<HTMLElement>(".rm-asks")!.scrollTop), 40);
  assert.deepEqual(s.errors(), []);
  await s.close();
});
