// Several requests wait at once: one is shown with arrows and "1 of 3", never a stack, so the chat stays readable. In a real browser, on a phone and on a computer.
// @reads /ui/src/v2/room/room.css
import test from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";
import type { Opened } from "../harness/browser.ts";

test.after(closeBrowser);

interface Seen { shown: number; count: string; lastInSight: boolean }

const look = (s: Opened): Promise<Seen> =>
  s.page.evaluate(() => {
    const shown = (e: Element): boolean => e.getClientRects().length > 0;
    const chat = document.querySelector("#rm-scroll")!;
    const last = [...chat.querySelectorAll(".msg")].pop()!;
    return {
      shown: [...document.querySelectorAll(".rm-asks .askc")].filter(shown).length,
      count: document.querySelector(".rm-asknav .n")?.textContent ?? "",
      lastInSight: last.getBoundingClientRect().bottom <= chat.getBoundingClientRect().bottom + 1,
    };
  });

for (const size of [{ width: 420, height: 800 }, { width: 1440, height: 900 }])
  test(`three requests, ${size.width} wide: one at a time, arrows move between them, and it folds away`, async () => {
    const s = await openSurface("room", { view: "room", id: "c:th_hold_three", size });
    await s.waitFor(".rm-ask:nth-child(2).open .hold");
    const first = await look(s);
    assert.equal(first.shown, 1, "never a stack");
    assert.equal(first.count, "1 of 3");
    assert.ok(first.lastInSight, "the card does not cover the chat");

    await s.click("#rm-asknext");
    await s.waitFor(".rm-ask:nth-child(3).open");
    assert.equal((await look(s)).count, "2 of 3");
    await s.click("#rm-askprev");
    await s.click("#rm-askprev");
    await s.waitFor(".rm-ask:nth-child(4).open");
    assert.equal((await look(s)).count, "3 of 3", "it goes round");

    await s.click("#rm-askfold");
    await s.page.waitForFunction(() => !document.querySelector(".rm-ask.open"));
    assert.equal((await look(s)).shown, 0);
    await s.click("#rm-askfold");
    await s.waitFor(".rm-ask.open");
    assert.equal((await look(s)).count, "3 of 3", "it opens where it was");
    assert.deepEqual(s.errors(), []);
    await s.close();
  });

test("one request alone stands open, with no arrows", async () => {
  const s = await openSurface("room", { view: "room", id: "c:th_hold_lines" });
  await s.waitFor(".askc .hold");
  assert.equal(await s.page.evaluate(() => document.querySelector(".rm-asknav")), null);
  await s.close();
});
