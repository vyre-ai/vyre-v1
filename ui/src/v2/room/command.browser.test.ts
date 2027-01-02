// A command asking for a yes says one thing in plain words and offers Allow and Deny at once; the command itself is folded under "See the command" and scrolls on its own. In a real browser, on a phone and on a computer.
// @reads /ui/src/v2/room/command.css
import test from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";

test.after(closeBrowser);

for (const size of [{ width: 390, height: 844 }, { width: 1440, height: 900 }])
  test(`a command card, ${size.width} wide: the sentence and both buttons first, the command folded`, async () => {
    const s = await openSurface("room", { view: "room", id: "c:th_hold_command", size });
    await s.waitFor(".askc .cmdsee");
    const read = () =>
      s.page.evaluate(() => {
        const c = document.querySelector<HTMLElement>(".askc")!;
        const yes = c.querySelector<HTMLElement>(`[data-answer="yes"]`)!;
        const all = c.querySelector<HTMLElement>(".cmdall")!;
        const r = yes.getBoundingClientRect();
        return {
          text: c.innerText,
          yes: !yes.hidden && r.height > 0 && r.bottom <= innerHeight,
          cross: !!document.querySelector(`.rm-asks [data-act="aside"], .rm-asks .askx`),
          shown: all.checkVisibility(),
          scrolls: all.scrollHeight > all.clientHeight + 1,
          tall: all.clientHeight,
          end: all.textContent!.includes("the-very-end"),
          nested: (() => { const w = c.querySelector<HTMLElement>(".askwords")!; return w.scrollHeight > w.clientHeight + 1; })(),
        };
      });
    const first = await read();
    assert.ok(first.text.includes("says: Rebuild the website from scratch"), first.text);
    assert.ok(!first.text.includes("npm run build"), "the command is not in sight until asked for");
    assert.equal(first.shown, false);
    assert.equal(first.yes, true, "Allow is offered at once");
    // it runs rm -rf: our sentence says so, and one tap is not a yes
    assert.ok(first.text.includes("It deletes things."), first.text);
    assert.equal(await s.page.evaluate(() => document.querySelector(`.askc [data-answer="yes"]`)!.getAttribute("data-hold")), "7");
    await s.click(".askc .cmdsee summary");
    const open = await read();
    assert.ok(open.shown && open.end, "the whole command is there");
    assert.ok(open.scrolls && open.tall <= 240, "a long one scrolls in its own box");
    assert.equal(open.yes, true, "opening it does not take Allow away");
    assert.equal(open.nested, false, "one scroll, not a scroll inside a scroll");
  });
