// The date stays at the top while a chat is scrolled, goes away after, and takes you to a day, also one that was not read yet.
// @reads /ui/src/v2/room/room.css
import test from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";

test.after(closeBrowser);

/** What the browser can do beside what the harness names. */
const hand = (s: { page: unknown }) => s.page as { hover(sel: string): Promise<void>; waitForTimeout(ms: number): Promise<void>; screenshot(o: { path: string }): Promise<unknown> };

/** A chat of five days, twelve messages a day. The newest two days are here; the others are read a day at a time. */
const open = async (theme: "light" | "dark" = "light", fails = false, since = "") => {
  const s = await openSurface("room", { view: "room", id: "c:list", theme, size: { width: 1100, height: 700 }, now: "2026-12-31T15:00:00Z" });
  await s.page.waitForSelector(".rm-comp");
  await s.page.evaluate(`(() => {
    const p = window.__v2.provider, get = p.get.bind(p), watch = p.watch.bind(p);
    const day = (d) => Array.from({ length: 12 }, (_, i) => ({ k: "m", id: "d" + d + "-" + i, day: "", at: "", seq: d * 100 + i, ts: Date.parse("2026-12-" + d + "T10:00:00Z") + i * 60000, by: "mira", text: "Day " + d + ", message " + i }));
    const long = (v) => ({ ...v, messages: [...day(30), ...day(31)], older: 30, since: ${JSON.stringify(since)} || undefined });
    window.asked = [];
    p.get = async (name, input) => {
      if (name === "room.thread") return long(await get(name, input));
      if (name !== "room.older") return get(name, input);
      window.asked.push(input.before);
      if (${fails}) throw new Error("gone");
      const d = input.before - 1;
      return { messages: day(d), before: d > 27 ? d : null };
    };
    p.watch = (name, input, on) => (name === "room.thread" ? watch(name, input, (v) => on(long(v))) : watch(name, input, on));
  })()`);
  await s.page.evaluate(`window.__v2.surface.update({ id: "c:other" })`);
  await hand(s).waitForTimeout(150);
  await s.page.evaluate(`window.__v2.surface.update({ id: "${since ? "calls:v3" : "c:list"}" })`);
  await s.page.waitForSelector('[data-mk="d31-11"]');
  return s;
};
type Opened = Awaited<ReturnType<typeof open>>;

const held = (s: Opened) =>
  s.page.evaluate(() => {
    const box = document.querySelector(".rm-date")!;
    const pill = box.querySelector(".rm-dateb")!.getBoundingClientRect();
    return { on: box.classList.contains("on"), words: box.textContent, top: Math.round(pill.top - document.querySelector("#rm-scroll")!.getBoundingClientRect().top) };
  });
/** Scrolls so that this message is in the middle. */
const goTo = async (s: Opened, id: string) => {
  await s.page.evaluate((m) => document.querySelector(`[data-mk="${m}"]`)!.scrollIntoView({ block: "center" }), id);
  await hand(s).waitForTimeout(80);
};
const pick = (s: Opened, day: string) =>
  s.page.evaluate((d) => {
    const f = document.querySelector<HTMLInputElement>("#rm-day")!;
    f.value = d;
    f.dispatchEvent(new Event("change", { bubbles: true }));
  }, day);
const offTop = (s: Opened, id: string) =>
  s.page.evaluate((m) => Math.round(document.querySelector(`[data-mk="${m}"]`)!.getBoundingClientRect().top - document.querySelector("#rm-scroll")!.getBoundingClientRect().top), id);

test("the date of what is being read is held at the top, and goes away when the scrolling stops", async () => {
  for (const theme of ["light", "dark"] as const) {
    const s = await open(theme);
    assert.equal((await held(s)).on, false, "at the newest message it says nothing");
    await goTo(s, "d31-6");
    assert.deepEqual(await held(s), { on: true, words: "Today", top: 8 });
    await goTo(s, "d30-9");
    assert.deepEqual(await held(s), { on: true, words: "Yesterday", top: 8 });
    if (process.env["SHOT_DIR"]) await hand(s).screenshot({ path: `${process.env["SHOT_DIR"]}/held-${theme}.png` });
    await s.advance(1600);
    assert.equal((await held(s)).on, false);
    assert.deepEqual(s.errors(), []);
    await s.close();
  }
});

test("the date never covers the line that says what is new since you were here", async () => {
  const s = await open("light", false, "d31-2");
  const lineAt = (px: number) =>
    s.page.evaluate((y) => {
      const sc = document.querySelector("#rm-scroll")!;
      sc.scrollTop += document.querySelector(".since")!.getBoundingClientRect().top - sc.getBoundingClientRect().top - y;
    }, px);
  await lineAt(200);
  await hand(s).waitForTimeout(80);
  assert.equal((await held(s)).on, true, "further down the line is not in its way");
  await lineAt(14);
  await hand(s).waitForTimeout(80);
  assert.equal((await held(s)).on, false, "the line is where the date would be");
  await lineAt(-60);
  await hand(s).waitForTimeout(80);
  assert.equal((await held(s)).on, true, "once the line has gone by, the date is back");
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("while the pointer is on the date it stays, and a press on it opens the calendar", async () => {
  const s = await open();
  await goTo(s, "d30-9");
  await hand(s).hover(".rm-dateb");
  await s.advance(5000);
  assert.equal((await held(s)).on, true);
  await s.page.evaluate(`HTMLInputElement.prototype.showPicker = function () { window.shown = this.id + " " + this.max; }`);
  await s.click(".rm-dateb");
  assert.equal(await s.page.evaluate("window.shown"), "rm-day 2026-12-31");
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("a picked day is read when it is not here yet, and its first message comes to the top", async () => {
  const s = await open();
  await goTo(s, "d30-9");
  await s.page.evaluate("window.asked.length = 0");
  await pick(s, "2026-12-28");
  await s.page.waitForSelector('[data-mk="d28-0"]');
  await hand(s).waitForTimeout(150);
  const top = await offTop(s, "d28-0");
  assert.equal(top >= 0 && top < 120, true, "the first message of that day is at the top, not at " + top);
  assert.equal((await held(s)).words, "Mon 28 Dec");
  assert.match(await s.text("#rm-scroll"), /Mon 28 Dec 10:00|Mon 28 Dec \d/);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("when older messages can not be read it says so, and the date is itself again", async () => {
  const s = await open("light", true);
  await goTo(s, "d30-9");
  await pick(s, "2026-12-27");
  await hand(s).waitForTimeout(150);
  assert.match(await s.text(), /Older messages could not be read/);
  assert.doesNotMatch(String((await held(s)).words), /Looking/);
  await s.close();
});
