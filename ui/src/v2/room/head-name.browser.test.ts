// On a phone, a name is not cut to two letters: at the top of a chat beside a long thread name, and on a reply beside a long model label.
// @reads /ui/src/v2/room/index.ts
// @reads /ui/src/v2/room/room.css
import test from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";

test.after(closeBrowser);

for (const width of [1280, 390, 320]) {
  test(`at ${width} wide a short name stays whole beside a long thread name`, async () => {
    const s = await openSurface("room", { id: "calls", size: { width, height: 760 } });
    await s.waitFor(".msg .hd b");
    const got = await s.page.evaluate(() => {
      const name = document.querySelector<HTMLElement>(".rm-head .rm-proj")!;
      const thread = document.querySelector<HTMLElement>(".rm-head .rm-thread");
      name.textContent = "Mira";
      if (thread) thread.querySelector("b")!.textContent = "Quarterly pipeline report for the dental clinics in the north region";
      const head = document.querySelector<HTMLElement>(".rm-head")!;
      const who = document.querySelector<HTMLElement>(".msg:not(.mine) .hd b")!;
      who.textContent = "Mira";
      const model = who.parentElement!.querySelector<HTMLElement>(".rm-model");
      if (model) model.textContent = "Opus 5.6, High effort, a label far longer than the line";
      return { replyCut: who.scrollWidth - who.clientWidth, model: !!model, cut: name.scrollWidth - name.clientWidth, threadWide: thread ? thread.clientWidth : null, over: head.scrollWidth - head.clientWidth };
    });
    assert.notEqual(got.threadWide, null, "the long thread name is there to compete with");
    if (width < 1280) assert.ok(await s.page.evaluate(() => (document.querySelector<HTMLElement>('.rm-head .rm-tlist[data-act="menu"]')?.offsetWidth ?? 0) > 0), "a phone has the thread button");
    if (process.env.SHOT) await s.page.screenshot({ path: `${process.env.SHOT}/head-${width}.png` });
    assert.ok(got.cut <= 0, `the name at the top is cut by ${got.cut}px`);
    assert.ok(got.model, "the reply has a model label to compete with");
    assert.ok(got.replyCut <= 0, `the name on a reply is cut by ${got.replyCut}px`);
    /* at the smallest width the buttons may leave no room for the thread's name */
    if (width >= 390 && got.threadWide !== null) assert.ok(got.threadWide > 30, `the thread name still shows (${got.threadWide}px)`);
    assert.ok(got.over <= 0, `the header sticks out by ${got.over}px`);
    await s.close();
  });
}

test("on a phone a short thread name is whole, and Copy context is in Chat options", async () => {
  const s = await openSurface("room", { id: "calls", size: { width: 390, height: 760 } });
  await s.waitFor(".rm-head .rm-thread b");
  const got = await s.page.evaluate(() => {
    const t = document.querySelector<HTMLElement>(".rm-head .rm-thread")!;
    return { name: t.querySelector("b")!.textContent, wide: t.clientWidth, cut: t.scrollWidth - t.clientWidth, copy: document.querySelectorAll('.rm-head [data-act="copyctx"]').length };
  });
  assert.equal(got.name, "Version 3 copy");
  assert.ok(got.wide > 0 && got.cut <= 0, `the thread name is cut by ${got.cut}px (${got.wide}px wide)`);
  assert.equal(got.copy, 0, "no button of its own");
  await s.click('.rm-head [data-act="cmopen"]');
  await s.waitFor('.rm-chat [data-act="copyctx"]');
  assert.ok(await s.page.evaluate(() => document.querySelector<HTMLElement>(".rm-chat [data-act=copyctx]")!.offsetHeight > 0), "the line is in the menu");
  await s.close();
});
