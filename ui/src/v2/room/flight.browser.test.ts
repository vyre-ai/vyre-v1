// The work rows fly between the chat and the side. Only a row moves, and nothing ever changes size.
import assert from "node:assert/strict";
import test from "node:test";
import { closeBrowser, openSurface } from "../harness/browser.ts";

test.after(closeBrowser);

const open = async (motion: boolean, width = 1440) => {
  const s = await openSurface("room", { view: "room", id: "c:list", size: { width, height: 900 }, motion });
  await s.page.waitForSelector(".v2 .wr-line");
  // a helper, so that there is a row to move: the one who leads is the line in the chat and the heading at the side
  await s.page.evaluate(`(() => {
    const p = window.__v2.provider, get = p.get.bind(p), watch = p.watch.bind(p);
    const crew = { total: 1, done: 0, working: 1, needs: 0, members: [{ id: "h1", agent: "sage", title: "Read the contracts", state: "working", step: "Reading Harbor.pdf", chat: true }] };
    p.get = async (name, input) => (name === "room.crew" ? crew : get(name, input));
    p.watch = (name, input, on) => (name === "room.crew" ? (on(crew), () => {}) : watch(name, input, on));
  })()`);
  await s.page.evaluate(`window.__v2.surface.update({ id: "c:other" })`);
  await s.page.waitForTimeout(150);
  await s.page.evaluate(`window.__v2.surface.update({ id: "c:list" })`);
  await s.page.waitForSelector(".v2 .wr-item");
  return s;
};

/** What is in the air the moment the icon is pressed: each copy, how it moves, and whether the real row waits unseen. */
const press = (s: Awaited<ReturnType<typeof open>>, act: string) =>
  s.page.evaluate((a) => {
    // the side is opened from the panel of the three dots
    if (a === "work-side") document.querySelector<HTMLElement>('.v2 .rm-head [data-act="cmopen"]')!.click();
    document.querySelector<HTMLElement>(`.v2 [data-act="${a}"]`)!.click();
    return [...document.querySelectorAll<HTMLElement>(".wr-flight .wr-item, .wr-flight .wr-line")].map((copy) => ({
      words: copy.textContent ?? "",
      frames: copy.getAnimations().flatMap((an) => (an.effect as KeyframeEffect).getKeyframes().map((k) => String(k["transform"] ?? ""))),
    }));
  }, act);

const settled = (s: Awaited<ReturnType<typeof open>>) => s.page.waitForFunction(() => !document.querySelector(".wr-flight"), null, { timeout: 3000 });

test("opening the side flies the row over, closing it flies it back, and it only moves", { timeout: 60_000 }, async () => {
  const s = await open(true);
  for (const act of ["work-side", "work-close"]) {
    const air = await press(s, act);
    assert.equal(air.length >= 1, true, act + " flies a row");
    for (const c of air) {
      assert.match(c.words, /Reading Harbor/);
      assert.equal(c.frames.some((f) => f.startsWith("translate(")), true);
      assert.equal(c.frames.some((f) => /scale|matrix/.test(f)), false, "a row never grows");
    }
    await settled(s);
  }
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("with motion turned off, and on a narrow screen, the rows change places without flying", { timeout: 60_000 }, async () => {
  for (const s of [await open(false), await open(true, 420)]) {
    assert.deepEqual(await press(s, "work-side"), []);
    assert.equal(await s.count(".wr-side"), 1);
    await s.close();
  }
});
