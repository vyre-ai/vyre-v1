// The TV in a real browser on its sample. The harness asks for less movement, so the slideshow waits for Play.
import test from "node:test";
// @reads /ui/src/v2/tv/index.ts
// @reads /ui/src/v2/tv/sample.ts
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";
import type { Opened } from "../harness/browser.ts";

test.after(closeBrowser);
const open = async (o: { width?: number; theme?: "light" | "dark" } = {}): Promise<Opened> => {
  const s = await openSurface("tv", { now: "2026-12-22T03:00:00Z", size: { width: o.width ?? 1440, height: 900 }, theme: o.theme ?? "light" });
  await s.waitFor(".stg .sc");
  return s;
};
const stage = (s: Opened): Promise<string> => s.text(".stg .sc:not(.out)").then((t) => t.replace(/\s+/g, " "));
const names = (s: Opened): Promise<string[]> =>
  s.page.evaluate(() => [...document.querySelectorAll(".v2 .th .tb[data-a=go]")].map((b) => b.getAttribute("title") ?? ""));
const acts = async (s: Opened): Promise<string[]> => (await s.calls()).filter((c) => c.kind === "act").map((c) => c.name);
const up = (s: Opened, n: number): Promise<void> => s.waitFor(`.pp span >> text=${n} of 4`);

test("the slides stand on the left, one is up, and the foot says which", async () => {
  const s = await open();
  assert.match(await s.text(".stg header"), /Northwind\s*03:00/);
  assert.deepEqual(await names(s), ["Booked calls", "Countdown to the move", '"Welcome, Tidewater"', "Money"]);
  assert.match(await stage(s), /3 booked calls this month Two to go by 31 January\./);
  assert.equal(await s.count(".stg .pl i"), 5);
  assert.equal(await s.count(".stg .pl i.on"), 3);
  assert.match(await s.text(".tvu"), /1 of 4, paused/);
  await s.click('.pp [data-a="next"]');
  await up(s, 2);
  assert.match(await stage(s), /45 days until the move 5 February/);
  await s.click('.pp [data-a="prev"]');
  await s.click('.pp [data-a="prev"]');
  await up(s, 4);
  assert.match(await stage(s), /\$18,420 money this month \$6,580 to go\./);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("played, it moves on by itself after the slide's time, and pause holds it", async () => {
  const s = await open();
  await s.click('[data-a="pause"]');
  assert.match(await s.text(".tvu"), /1 of 4, 12 seconds/);
  await s.advance(11_000);
  await up(s, 1);
  await s.advance(1500);
  await up(s, 2);
  await s.click('[data-a="pause"]');
  await s.advance(60_000);
  await up(s, 2);
  assert.match(await s.text(".stg header"), /03:0[1-9]/);
  await s.close();
});

test("the arrows walk the list, and with Alt carry the slide", async () => {
  const s = await open();
  await s.press(".th:nth-child(1) .tb", "ArrowDown");
  await up(s, 2);
  await s.press(".th:nth-child(2) .tb", "Alt+ArrowDown");
  await s.waitFor(".tvu >> text=Countdown to the move is slide 3 now.");
  assert.equal((await names(s))[2], "Countdown to the move");
  await s.click('.tvu [data-a="undo"]');
  await s.waitFor('.th:nth-child(2) .tb[title="Countdown to the move"]');
  assert.deepEqual(await acts(s), ["tv.move", "tv.move"]);
  await s.close();
});

test("a slide can be removed and brought back to its place", async () => {
  const s = await open();
  await s.page.click('.v2 .th:nth-child(2)');
  await s.click('.th:nth-child(2) [data-a="del"]');
  await s.waitFor(".tvu >> text=Countdown to the move: removed.");
  assert.equal(await s.count(".th .tb[data-a=go]"), 3);
  await s.click('.tvu [data-a="undo"]');
  await s.waitFor('.th:nth-child(2) .tb[title="Countdown to the move"]');
  assert.deepEqual(await acts(s), ["tv.remove", "tv.add", "tv.move"]);
  await s.close();
});

test("dragging a slide puts it in another place", async () => {
  const s = await open();
  await s.page.evaluate(() => {
    const [a, , c] = [...document.querySelectorAll(".v2 .th")];
    const from = a!.getBoundingClientRect();
    const to = c!.getBoundingClientRect();
    const at = (type: string, x: number, y: number, on: EventTarget): boolean =>
      on.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y }));
    at("pointerdown", from.x + 20, from.y + 20, a!);
    at("pointermove", to.x + 20, to.bottom - 5, window);
    at("pointerup", to.x + 20, to.bottom - 5, window);
  });
  await s.waitFor(".tvu >> text=Booked calls is slide 3 now.");
  assert.equal((await names(s))[2], "Booked calls");
  await s.close();
});

test("a change that arrives during a drag does not pull the slide out from under the finger", async () => {
  const s = await open();
  await s.page.evaluate(async () => {
    const [a, , c] = [...document.querySelectorAll(".v2 .th")];
    const from = a!.getBoundingClientRect();
    const to = c!.getBoundingClientRect();
    const at = (type: string, x: number, y: number, on: EventTarget): boolean =>
      on.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y }));
    at("pointerdown", from.x + 20, from.y + 20, a!);
    at("pointermove", from.x + 20, from.y + 40, window);
    // somebody else adds a slide while this one is held
    const app = (window as unknown as { __v2: { provider: { act(a: string, i: unknown): Promise<unknown> } } }).__v2;
    await app.provider.act("tv.add", { slide: { kind: "clock" } });
  });
  await s.waitFor(".pp span >> text=1 of 5");
  await s.page.evaluate(() => {
    const [, , c] = [...document.querySelectorAll(".v2 .th:not(.dr)")];
    const to = c!.getBoundingClientRect();
    const at = (type: string): boolean =>
      window.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, clientX: to.x + 20, clientY: to.top + 5 }));
    at("pointermove");
    at("pointerup");
  });
  await s.waitFor(".tvu >> text=Booked calls is slide 3 now.");
  assert.equal((await names(s))[2], "Booked calls");
  assert.equal((await names(s)).length, 5);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("a clock or a message can be added, and the new slide is up", async () => {
  const s = await open();
  await s.click('[data-a="add"]');
  assert.match(await stage(s), /What should it show\? A clock A message/);
  await s.press('[data-a="add"]', "Escape");
  assert.match(await stage(s), /booked calls/);
  await s.click('[data-a="add"]');
  await s.click('[data-a="add-clock"]');
  await s.waitFor(".tvu >> text=Clock: added.");
  await s.waitFor(".stg .sc:not(.out) [data-clock]");
  assert.match(await stage(s), /03:00 Tuesday,? 22 December/);
  await s.click('[data-a="add"]');
  await s.click('[data-a="add-message"]');
  await s.fill(".tvu input", "Lunch at one");
  await s.press(".tvu input", "Enter");
  await s.waitFor(".stg h1.tx >> text=Lunch at one");
  assert.equal((await names(s)).length, 6);
  const added = (await s.calls()).filter((c) => c.name === "tv.add").map((c) => c.input);
  assert.deepEqual(added, [{ slide: { kind: "clock" } }, { slide: { kind: "text", text: "Lunch at one" } }]);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("full screen fills the display, arrows still move, and Escape leaves", async () => {
  const s = await open({ theme: "dark" });
  await s.click('[data-a="full"]');
  const filled = (): Promise<boolean> =>
    s.page.evaluate(() => {
      const r = document.querySelector(".lift .stg")?.getBoundingClientRect();
      return !!r && r.width >= innerWidth && r.height >= innerHeight;
    });
  assert.equal(await filled(), true);
  await s.page.press("body", "ArrowRight");
  await s.page.waitForSelector(".lift .stg h2 >> text=until the move", { timeout: 5000 });
  await s.page.press("body", "Escape");
  assert.equal(await s.page.evaluate(() => document.querySelectorAll(".lift").length), 0);
  await up(s, 2);
  assert.equal(await s.count(".stb .stg"), 1);
  await s.close();
});

test("on a narrow screen the slides lie in a row under the screen, and nothing runs off the side", async () => {
  for (const width of [1000, 420]) {
    const s = await open({ width });
    const got = await s.page.evaluate(() => {
      const screen = document.querySelector(".v2 .stg")!.getBoundingClientRect();
      const list = document.querySelector(".v2 .str")!;
      const root = document.querySelector(".v2")!;
      return { row: getComputedStyle(list).flexDirection, under: list.getBoundingClientRect().top >= screen.bottom, over: root.scrollWidth > root.clientWidth, wide: screen.width };
    });
    assert.equal(got.over, false, `${width}`);
    assert.equal(got.row, width === 420 ? "row" : "column");
    assert.equal(got.under, width === 420);
    assert.ok(got.wide > (width === 420 ? 350 : 500), `${width}: ${got.wide}`);
    await s.close();
  }
});

test("an admin types the code from the TV, is told it is on, and can stop it", async () => {
  const s = await open();
  await s.click('[data-a="pair"]');
  assert.match(await s.text(".tvu"), /On the TV, open .*\/tv\. Then type its code/);
  // a wrong code says so, and the box stays to type it again
  await s.fill(".tvu input", "zzzz");
  await s.waitFor(".tvu >> text=That code is not on any TV.");
  assert.equal(await s.count(".tvu input"), 1);
  await s.fill(".tvu input", "abc");
  await s.press(".tvu input", "Enter");
  assert.deepEqual(await acts(s), ["tv.pair"], "three letters are not a code yet");
  await s.fill(".tvu input", "abcd");
  await s.waitFor(".tvu >> text=Your TV is on. It shows this and opens nothing.");
  await s.waitFor('.tvu .onn >> text=On your TV now');
  assert.equal(await s.count('[data-a="pair"]'), 0);
  await s.click('[data-a="off"]');
  await s.waitFor(".tvu >> text=The TV is off. It needs a new code to come back.");
  await s.waitFor('[data-a="pair"]');
  assert.deepEqual(await acts(s), ["tv.pair", "tv.pair", "tv.stop"]);
  const codes = (await s.calls()).filter((c) => c.name === "tv.pair").map((c) => c.input);
  assert.deepEqual(codes, [{ code: "ZZZZ" }, { code: "ABCD" }]);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("the code box can be left, by Cancel or by Escape", async () => {
  const s = await open({ width: 420 });
  await s.click('[data-a="pair"]');
  await s.click('[data-a="nopair"]');
  await s.click('[data-a="pair"]');
  await s.press(".tvu input", "Escape");
  await s.waitFor('[data-a="pair"]');
  assert.equal(await s.count(".tvu input"), 0);
  assert.deepEqual(await acts(s), []);
  await s.close();
});

test("with nothing to answer it says so and offers to try again", async () => {
  const s = await openSurface("tv", { data: "nomaps" });
  await s.waitFor('[role="alert"]');
  assert.match(await s.text(), /The TV could not be loaded\.\s*Try again/);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

/** From now on every ask for the slides fails with this code. */
const failWith = (s: Opened, code: string): Promise<void> =>
  s.page.evaluate((c) => {
    const app = (window as unknown as { __v2: { provider: { get(q: string, i: unknown): Promise<unknown> } } }).__v2;
    const get = app.provider.get.bind(app.provider);
    app.provider.get = (q, i) => (q === "tv.show" ? Promise.reject(Object.assign(new Error("no"), { code: c })) : get(q, i));
  }, code);
const minutes = async (s: Opened, n: number): Promise<void> => {
  for (let i = 0; i < n; i++) await s.advance(60_000);
};

test("somebody who loses access stops seeing the figures", async () => {
  const s = await open();
  await s.click('[data-a="full"]');
  await failWith(s, "permission.no_grant");
  await minutes(s, 6);
  await s.waitFor(".tv-state >> text=You can no longer see the TV.");
  assert.equal(await s.count(".stg, .th"), 0);
  await s.close();
});

test("when Vyre can not be reached the slides stay, and say how old they are", async () => {
  const s = await open();
  assert.doesNotMatch(await s.text(".stg header"), /Figures from/);
  await failWith(s, "unreachable");
  await minutes(s, 6);
  await s.waitFor(".stg header >> text=Figures from 03:00");
  assert.match(await stage(s), /3 booked calls this month/);
  await s.close();
});

test("on a phone the box for the TV's code stays on the screen, and what went wrong is read on full lines", async () => {
  const s = await open({ width: 420 });
  await s.click('[data-a="pair"]');
  await s.page.fill(".tvu input", "ZZZZ");
  await s.waitFor('.tvu [role="alert"]');
  const fits = await s.page.evaluate(() => [...document.querySelectorAll(".tvu label, .tvu input, .tvu button, .tvu p")].map((e) => e.getBoundingClientRect()).every((r) => r.left >= 0 && r.right <= 420));
  assert.ok(fits, "nothing runs off the side");
  assert.ok(await s.page.evaluate(() => document.querySelector(".tvu p")!.getBoundingClientRect().width > 300), "the message is not a thin column");
  await s.close();
});

test("try a win: the number takes the whole screen for five seconds, then the slide is back", async () => {
  const s = await open();
  await s.click('.tvu [data-a="win"]');
  await s.waitFor(".stg .win");
  assert.match((await s.text(".stg .win")).replace(/\s+/g, " "), /Booked calls went up\. Now 3 this month\. Two to go by 31 January\./);
  await s.advance(5_700);
  await s.advance(700);
  assert.equal(await s.count(".stg .win"), 0);
  assert.match(await stage(s), /3 booked calls/);
  assert.deepEqual(await acts(s), [], "trying it changes nothing and puts nothing on a TV");
  assert.deepEqual(s.errors(), []);
  await s.close();
});

const tell = (s: Opened, text: string): Promise<boolean> =>
  s.page.evaluate((t) => (globalThis as unknown as { __v2: { surface: { say(t: string): boolean } } }).__v2.surface.say(t), text);

test("a sentence typed to the TV adds a slide and changes it, each with its Undo", async () => {
  const s = await open();
  assert.equal(await tell(s, "add replies"), true);
  await s.waitFor(".tvu >> text=Replies: added.");
  assert.equal((await names(s))[1], "Replies", "it goes after the slide that was up");
  assert.equal(await tell(s, "make it green"), true);
  await s.waitFor('.tvu [data-a="undo"]');
  await s.click('.tvu [data-a="undo"]');
  assert.equal(await tell(s, "what is our biggest customer worth to us"), false, "not about the slides: an agent takes it");
  assert.deepEqual(s.errors(), []);
  await s.close();
});
