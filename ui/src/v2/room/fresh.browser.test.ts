// After a fresh start the new talk sits high with the older talk just above it, also while a question takes room at the foot of the chat.
// @reads /ui/src/v2/fresh.css
// @reads /ui/src/v2/room/room.css
// @reads /ui/src/v2/phone/index.ts
// @reads /ui/src/v2/phone/threads.ts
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

test("the faded older talk comes back at full strength on a scroll up, a press, or the up key in an empty box", async () => {
  const s = await openSurface("room", { size: { width: 1440, height: 900 } });
  await s.waitFor(".msg .md");
  const got = await s.page.evaluate(async () => {
    const scroller = document.querySelector<HTMLElement>(".rm-scroll")!;
    const field = () => document.querySelector<HTMLTextAreaElement>("#rm-field")!;
    const tick = () => new Promise((done) => setTimeout(done, 60));
    const fill = (gap: string) => {
      const conv = document.querySelector<HTMLElement>(".rm-conv")!;
      conv.innerHTML = "<div class=fr-old>" + "<p>older talk</p>".repeat(60) + `</div><div class=fr-gap data-mk=${gap}></div><div class=fr-now><p>now</p></div>`;
      talk = conv.querySelector<HTMLElement>(".fr-old")!;
    };
    let talk: HTMLElement;
    const lit = () => talk.classList.contains("fr-lit");
    const up = () => field().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true }));
    const out: Record<string, unknown> = {};
    fill("a");
    out.faded = getComputedStyle(talk.firstElementChild!).opacity;
    scroller.scrollTop = scroller.scrollHeight;
    await tick();
    out.atEnd = lit();
    scroller.scrollTop -= 200;
    await tick();
    out.scrolled = lit();
    out.strong = getComputedStyle(talk.firstElementChild!).opacity;
    fill("b");
    (talk.firstElementChild as HTMLElement).click();
    out.pressed = lit();
    fill("c");
    field().value = "";
    up();
    out.upKey = lit();
    fill("d");
    field().value = "half a line";
    up();
    out.withWords = lit();
    return out;
  });
  assert.ok(Number(got.faded) < 1, `older talk starts faded: ${JSON.stringify(got)}`);
  assert.deepEqual({ ...got, faded: 0 }, { faded: 0, atEnd: false, scrolled: true, strong: "1", pressed: true, withWords: false, upKey: true });
  await s.close();
});

test("on the phone, a press on the faded older talk brings it back", async () => {
  const s = await openSurface("phone", { view: "thread", id: "calls:v3", size: { width: 390, height: 844 } });
  await s.waitFor(".chat");
  const got = await s.page.evaluate(() => {
    const scr = document.querySelector<HTMLElement>(".scr, .at, .ak-body")!;
    scr.innerHTML = "<div class=fr-old><p>older talk</p></div><div class=fr-gap data-fr=a></div><div class=fr-now><p>now</p></div>";
    const talk = scr.querySelector<HTMLElement>(".fr-old")!;
    const line = talk.firstElementChild as HTMLElement;
    const faded = getComputedStyle(line).opacity;
    line.click();
    return { faded: Number(faded) < 1, strong: getComputedStyle(line).opacity, lit: talk.classList.contains("fr-lit") };
  });
  assert.deepEqual(got, { faded: true, strong: "1", lit: true });
  await s.close();
});
