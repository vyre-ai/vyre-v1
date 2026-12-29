// Every card that waits for a person says who asks, on top, and its buttons are big enough for a thumb with the words in the middle.
import test from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";
test.after(closeBrowser);

for (const [width, height] of [[1440, 900], [420, 860]] as const) {
  test(`who asks and the buttons at ${width} wide`, { timeout: 120000 }, async () => {
    const s = await openSurface("room", { size: { width, height }, view: "room", id: "c:th_hold_three" } as never);
    await s.waitFor(".askc .askby");
    const got = await s.page.evaluate(() => {
      const card = document.querySelector(".rm-ask.open > .askc, .rm-asks > .askc") as HTMLElement;
      const box = card.getBoundingClientRect();
      const dock = (card.closest(".rm-asks") as HTMLElement).getBoundingClientRect();
      return {
        name: (card.querySelector(".askby") as HTMLElement).innerText.trim(),
        buttons: Array.from(card.querySelectorAll(".prb > .do, .prb > .undo") as ArrayLike<HTMLElement>).filter((b) => b.offsetHeight > 0).map((b) => ({ h: b.getBoundingClientRect().height, align: getComputedStyle(b).justifyContent })),
        offCentre: Math.abs(box.left - dock.left - (dock.right - box.right)),
      };
    });
    assert.equal(got.name, "Mira");
    assert.ok(got.buttons.length >= 2);
    for (const b of got.buttons) assert.deepEqual({ tall: b.h >= 44, align: b.align }, { tall: true, align: "center" });
    assert.ok(got.offCentre <= 2, `the card is ${got.offCentre}px off the middle`);
    await s.close();
  });
}
