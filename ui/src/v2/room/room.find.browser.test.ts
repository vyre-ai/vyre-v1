// Find in this chat in a real browser: Cmd F, the words lit where they stand, Enter steps, Escape closes.
import test from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";

test.after(closeBrowser);

for (const width of [420, 1280]) {
  test("find at " + width + " px: Ctrl F, type, Enter goes on, Escape closes", async () => {
    const s = await openSurface("room", { size: { width, height: 760 } });
    await s.waitFor(".rm-conv .msg");
    await s.page.locator("#rm-field").click();
    await s.page.keyboard.press("Control+f");
    await s.waitFor("#rm-seek");
    await s.page.keyboard.type("the");
    const count = () => s.page.evaluate(() => document.querySelector("#rm-fcount")?.textContent ?? "");
    const lit = () =>
      s.page.evaluate(() => {
        const now = (CSS as unknown as { highlights: Map<string, Set<Range>> }).highlights.get("rm-find-now");
        const r = now && [...now][0];
        if (!r) return null;
        const b = r.getBoundingClientRect();
        const list = document.querySelector("#rm-scroll")!.getBoundingClientRect();
        return { words: r.toString().toLowerCase(), inView: b.top >= list.top && b.bottom <= list.bottom, top: b.top };
      });
    // counted from the oldest: the newest match is the last one
    const [, last] = /^(\d+) of \1$/.exec(await count()) ?? [];
    assert.ok(Number(last) > 2, await count());
    const cut = await s.page.evaluate(() => {
      const n = document.querySelector("#rm-fcount")!;
      return n.scrollWidth - n.clientWidth;
    });
    assert.equal(cut, 0, "the count is read in full");
    const first = await lit();
    assert.equal(first?.words, "the");
    assert.equal(first?.inView, true, "the newest match is on screen");
    await s.page.keyboard.press("Enter");
    assert.equal(await count(), `${Number(last) - 1} of ${last}`);
    assert.equal((await lit())?.inView, true);
    await s.page.keyboard.press("Shift+Enter");
    assert.equal(await count(), `${last} of ${last}`);
    // the arrows keep the keyboard
    await s.page.locator("#rm-fup").focus();
    await s.page.keyboard.press("Enter");
    assert.equal(await count(), `${Number(last) - 1} of ${last}`);
    assert.equal(await s.page.evaluate(() => document.activeElement?.id), "rm-fup");
    // far from the bottom, a new message with the word in it leaves the found one shown, where it was
    for (let i = 2; i < Number(last); i++) await s.page.keyboard.press("Enter");
    assert.equal(await count(), `1 of ${last}`);
    const before = await lit();
    await s.page.locator("#rm-field").fill("then the other one");
    await s.page.keyboard.press("Enter");
    await s.waitFor(".rm-conv >> text=then the other one");
    const after = await count();
    assert.equal(after.split(" of ")[0], "1", after);
    assert.ok(Number(after.split(" of ")[1]) > Number(last), after);
    assert.equal((await lit())?.inView, true);
    assert.ok(Math.abs((await lit())!.top - before!.top) < 2, "the list did not move");
    await s.page.locator("#rm-seek").focus();
    await s.page.keyboard.type("zzzz");
    assert.equal(await count(), "Nothing says that");
    assert.equal(await lit(), null);
    const bar = await s.page.evaluate(() => {
      const b = document.querySelector(".rm-find")!.getBoundingClientRect();
      return { l: b.left, r: b.right, w: window.innerWidth };
    });
    assert.ok(bar.l >= 0 && bar.r <= bar.w, "the bar stays on the screen");
    await s.page.keyboard.press("Escape");
    assert.equal(await s.page.locator("#rm-seek").count(), 0);
    assert.equal(await s.page.evaluate(() => document.activeElement?.id), "rm-field", "back to the message box");
    assert.deepEqual(s.errors(), []);
    await s.close();
  });
}
