// The chat's own look: blue ticks and the word Read, the time beside my message, the date in the middle, the memory mark by the name.
// @reads /ui/src/v2/room/room.css /ui/src/v2/composer.css /ui/src/v2/tokens.css
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { closeBrowser, openSurface } from "../harness/browser.ts";

test.after(closeBrowser);

const SHOTS = process.env["VYRE_SHOTS"];

/** A picture of the page as it is, only when VYRE_SHOTS names a folder. */
async function shoot(page: object, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  writeFileSync(`${SHOTS}/${name}.png`, await (page as { screenshot(): Promise<Buffer> }).screenshot());
}

for (const theme of ["light", "dark"] as const)
  test(`a chat in ${theme}: ticks, time, date and memory mark stand where the drawing has them`, async () => {
    const s = await openSurface("room", { id: "web", theme, size: { width: 1440, height: 900 } });
    await s.waitFor(".rm-ticks.read");
    const seen = await s.page.evaluate(() => {
      const box = (sel: string) => document.querySelector(sel)!.getBoundingClientRect();
      const tick = document.querySelector(".rm-ticks.read")!;
      const said = tick.closest(".msg")!.querySelector(".rm-said")!;
      const time = said.querySelector(".rm-at")!.getBoundingClientRect();
      const bub = said.querySelector(".bub")!.getBoundingClientRect();
      const day = box(".day");
      const conv = box(".rm-conv");
      return {
        words: tick.textContent,
        colour: getComputedStyle(tick.querySelector("svg")!).color,
        beside: time.right < bub.left && time.top > bub.top && time.bottom < bub.bottom,
        corners: (["borderTopLeftRadius", "borderTopRightRadius", "borderBottomRightRadius", "borderBottomLeftRadius"] as const).map((c) => parseFloat(getComputedStyle(said.querySelector(".bub")!)[c])),
        middle: Math.abs(day.left + day.width / 2 - conv.left - conv.width / 2) < 1,
      };
    });
    assert.deepEqual(seen, { words: "Read", colour: "rgb(10, 132, 255)", beside: true, corners: [26.1, 26.1, 26.1, 26.1], middle: true });
    await shoot(s.page, `feel-${theme}`);
    await (s.page as unknown as { hover(sel: string): Promise<void> }).hover(".msg.mine:has(.rm-ticks) .bub");
    await s.page.waitForFunction(() => getComputedStyle(document.querySelector(".msg.mine:has(.rm-ticks) .rm-at")!).opacity === "1");
    await shoot(s.page, `feel-${theme}-hover`);
    assert.deepEqual(s.errors(), []);
    await s.close();
  });

for (const theme of ["light", "dark"] as const)
  test(`what an agent saved to memory in ${theme}: a mark right after its name, and the words with Undo under it`, async () => {
    const s = await openSurface("room", { id: "calls", view: "v3", theme, size: { width: 1440, height: 900 } });
    await s.waitFor(".rm-kept");
    const beside = await s.page.evaluate(() => {
      const mark = document.querySelector(".rm-kept")!;
      return { after: mark.previousElementSibling?.tagName, gap: mark.getBoundingClientRect().left - mark.previousElementSibling!.getBoundingClientRect().right < 12 };
    });
    assert.deepEqual(beside, { after: "B", gap: true });
    await s.click(".rm-kept");
    await s.waitFor(".rm-keptl");
    assert.match(await s.page.innerText(".rm-keptl"), /Demo calls are booked on weekday mornings\.\s*Undo/);
    await shoot(s.page, `feel-${theme}-memory`);
    assert.deepEqual(s.errors(), []);
    await s.close();
  });

for (const theme of ["light", "dark"] as const)
  test(`a shared chat in ${theme}: one quiet line says it was saved, and a press shows the words with Undo`, async () => {
    const s = await openSurface("room", { id: "calls", view: "bounce", theme, size: { width: 1440, height: 900 } });
    await s.waitFor(".rm-keptn");
    assert.equal((await s.page.innerText(".rm-keptn")).trim(), "Saved to memory");
    await s.click(".rm-keptn .ref");
    assert.match(await s.page.innerText(".rm-keptn .rm-keptl"), /Bounced addresses are checked on Mondays\.\s*Undo/);
    const lefts = await s.page.evaluate(() => [".ref", ".rm-keptl"].map((x) => document.querySelector(".rm-keptn " + x)!.getBoundingClientRect().left));
    assert.equal(lefts[1], lefts[0], "the opened words start where the line starts");
    await shoot(s.page, `feel-${theme}-memory-shared`);
    await s.click(".rm-keptn .undo");
    await s.waitFor(".rm-keptn .gone");
    assert.match(await s.page.innerText(".rm-keptn .gone"), /Removed/);
    assert.deepEqual(s.errors(), []);
    await s.close();
  });

for (const theme of ["light", "dark"] as const)
  test(`a thread in ${theme}: a box of one line, and only emoji come large, without a bubble, and move`, async () => {
    const s = await openSurface("room", { id: "web", theme, motion: true, size: { width: 1440, height: 900 } });
    await s.waitFor(".rm-side .rm-srow");
    assert.equal(await s.count(".v-box.one"), 0, "the main chat keeps the full box");
    await shoot(s.page, `feel-${theme}-box`);
    await s.click(".rm-side .rm-srow");
    await s.waitFor(".v-box.one #rm-field");
    await shoot(s.page, `feel-${theme}-thread`);
    const box = await s.page.evaluate(() => {
      const b = document.querySelector(".rm-comp")!.getBoundingClientRect();
      const send = document.querySelector(".rm-comp .send")!.getBoundingClientRect();
      return { height: Math.round(b.height), send: Math.round(send.width), inside: send.right <= b.right && send.top >= b.top };
    });
    assert.deepEqual(box, { height: 54, send: 38, inside: true });
    await s.fill("#rm-field", "\u{1F389} \u2764\uFE0F \u{1F386}");
    await s.press("#rm-field", "Enter");
    await s.waitFor(".bub.big .rm-emo.beat");
    const look = await s.page.evaluate(() => {
      const c = getComputedStyle(document.querySelector(".bub.big")!);
      return { size: c.fontSize, back: c.backgroundColor, moves: Array.from(document.querySelectorAll(".bub.big .rm-emo")).map((e) => e.getAnimations().length) };
    });
    assert.deepEqual(look, { size: "44px", back: "rgba(0, 0, 0, 0)", moves: [1, 1, 1] });
    await s.page.waitForFunction(() => Array.from(document.querySelectorAll(".bub.big .rm-emo")).every((e) => e.getAnimations().every((a: Animation) => a.playState === "finished")));
    await shoot(s.page, `feel-${theme}-emoji`);
    await s.click(".bub.big .rm-emo.pop");
    assert.equal(await s.page.evaluate(() => document.querySelector(".bub.big .rm-emo.pop")!.getAnimations()[0]?.playState), "running");
    assert.deepEqual(s.errors(), []);
    await s.close();
  });

test("which model wrote an answer shows only when the pointer is on it", async () => {
  const s = await openSurface("room", { id: "web", size: { width: 1280, height: 850 } });
  await s.waitFor(".rm-model");
  const seen = () => s.page.evaluate(() => getComputedStyle(document.querySelector(".rm-model")!).opacity);
  assert.equal(await seen(), "0");
  await (s.page as unknown as { hover(sel: string): Promise<void> }).hover(".msg:has(.rm-model) .md");
  await s.page.waitForFunction(() => getComputedStyle(document.querySelector(".rm-model")!).opacity === "1");
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("on a phone the buttons under my message stand clear of its bubble", async () => {
  const s = await openSurface("room", { id: "web", size: { width: 390, height: 844 }, touch: true });
  await s.waitFor(".msg.mine .rm-bar");
  const gap = await s.page.evaluate(() => {
    const m = document.querySelector(".msg.mine:has(.bub)")!;
    return m.querySelector(".rm-bar")!.getBoundingClientRect().top - m.querySelector(".bub")!.getBoundingClientRect().bottom;
  });
  assert.ok(gap >= 4, `the buttons start ${gap}px under the bubble`);
  await s.close();
});

test("who is working stays on one line in a narrow window", async () => {
  const s = await openSurface("room", { id: "web", size: { width: 390, height: 800 } });
  await s.waitFor(".rm-now");
  const line = await s.page.evaluate(() => {
    const words = document.querySelector<HTMLElement>(".rm-now > span:last-child")!;
    return { cut: words.scrollWidth > words.clientWidth, height: Math.round(words.getBoundingClientRect().height) };
  });
  assert.equal(line.cut, true, "the sample's words are longer than the window");
  assert.ok(line.height <= 22, `one line, not ${line.height}px`);
  await shoot(s.page, "feel-narrow");
  await s.close();
});

for (const theme of ["light", "dark"] as const)
  test(`the microphone in ${theme}: beside Send as in the drawing, and without a voice key a press says what is missing`, async () => {
    const s = await openSurface("room", { id: "web", theme, size: { width: 1440, height: 900 } });
    await s.waitFor(".rm-comp .mic");
    const gap = await s.page.evaluate(() => document.querySelector(".rm-comp .send")!.getBoundingClientRect().left - document.querySelector(".rm-comp .mic")!.getBoundingClientRect().right);
    assert.ok(gap >= 0 && gap < 12, `${gap}px between them`);
    await shoot(s.page, `mic-${theme}`);
    await s.click(".rm-comp .mic");
    await s.waitFor(".rm-notice");
    assert.match(await s.page.innerText(".rm-notice"), /Talk needs a voice key first\.\s*Add a key/);
    await shoot(s.page, `mic-${theme}-pressed`);
    assert.deepEqual(s.errors(), []);
    await s.close();
  });
