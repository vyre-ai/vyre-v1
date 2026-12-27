// After a fresh start the new talk sits high with the older talk just above it, also while a question takes room at the foot of the chat.
// @reads /ui/src/v2/fresh.css
// @reads /ui/src/v2/room/room.css
import test from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";

test.after(closeBrowser);

for (const size of [{ width: 1440, height: 900 }, { width: 1000, height: 700 }])
  test(`with a question open after a fresh start, the talk above it can still be seen, at ${size.width} wide`, async () => {
    const s = await openSurface("room", { size });
    await s.waitFor(".msg .md");
    const got = await s.page.evaluate(() => {
      const scroller = document.querySelector<HTMLElement>(".rm-scroll")!;
      const conv = scroller.querySelector<HTMLElement>(".rm-conv")!;
      conv.innerHTML = "<div class=fr-old>" + "<p>older talk</p>".repeat(30) + "</div><div class=fr-gap></div><div class=fr-now><p id=mine>my question to you</p></div>";
      const card = document.createElement("div");
      card.style.cssText = "height:220px;flex:none";
      document.querySelector<HTMLElement>(".rm-foot")!.prepend(card);
      scroller.scrollTop = scroller.scrollHeight;
      const box = scroller.getBoundingClientRect();
      const top = (q: string) => document.querySelector(q)!.getBoundingClientRect().top - box.top;
      return { mine: top("#mine"), old: top(".fr-old > p:last-child"), height: box.height };
    });
    assert.ok(got.mine >= 0 && got.mine < got.height, `my message is in view: ${JSON.stringify(got)}`);
    assert.ok(got.old >= 0, `the talk above it is in view: ${JSON.stringify(got)}`);
    await s.close();
  });
