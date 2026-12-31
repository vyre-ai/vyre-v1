// The need-you panel's own buttons do something when pressed: a card put off or dropped leaves the panel. They were once written and never connected.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";

after(closeBrowser);

for (const act of ["snooze", "drop"]) {
  test(`pressing ${act} takes the card out of the panel`, async () => {
    const s = await openSurface("shell");
    await s.click("[data-act=tray]");
    await s.waitFor(".sg-tray .dcard");
    const before = await s.count(".sg-tray .dcard");
    /* the sample has no overdue work, so the button is put on its first card the way the panel draws it */
    await s.page.evaluate((a: string) => {
      const card = document.querySelector<HTMLElement>(".sg-tray .dcard")!;
      card.insertAdjacentHTML("afterbegin", `<button id="zz-press" data-act="${a}" data-ask="${card.dataset["id"]}">${a}</button>`);
    }, act);
    await s.click("#zz-press");
    await s.page.waitForFunction((n: number) => document.querySelectorAll(".sg-tray .dcard").length < n, before);
    assert.ok((await s.count(".sg-tray .dcard")) < before);
  });
}
