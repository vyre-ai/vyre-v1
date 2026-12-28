// The ring turns while someone works, keeps the style sheet in charge of it, and lies still when the machine asks for calm.
import assert from "node:assert/strict";
import test from "node:test";
import { closeBrowser, openSurface } from "../harness/browser.ts";

test.after(closeBrowser);

const look = async (id: string, motion: boolean) => {
  const s = await openSurface("room", { view: "room", id, motion, size: { width: 1440, height: 900 } });
  await s.page.waitForSelector(".rm-ring", { state: "attached" });
  const got = await s.page.evaluate(() => {
    const ring = document.querySelector<HTMLElement>(".rm-ring")!;
    return { seen: getComputedStyle(ring).visibility, turning: ring.getAnimations({ subtree: true }).filter((a) => (a as CSSAnimation).animationName === "rm-turn" && a.playState === "running").length };
  });
  assert.deepEqual(s.errors(), []);
  await s.close();
  return got;
};

test("a working agent lights a ring that turns, edge and glow", { timeout: 60_000 }, async () => {
  assert.deepEqual(await look("c:list", true), { seen: "visible", turning: 2 });
});

test("with motion turned off the ring is lit and still", { timeout: 60_000 }, async () => {
  assert.deepEqual(await look("c:list", false), { seen: "visible", turning: 0 });
});

test("with nobody at work there is no ring and nothing turns", { timeout: 60_000 }, async () => {
  assert.deepEqual(await look("c:v3", true), { seen: "hidden", turning: 0 });
});

test("the ring carries the colour of who is at work, not a plain grey edge", { timeout: 60_000 }, async () => {
  const s = await openSurface("room", { view: "room", id: "c:list", size: { width: 1440, height: 900 } });
  await s.page.waitForSelector(".rm-ring.on", { state: "attached" });
  const light = await s.page.evaluate(() => document.querySelector<HTMLElement>(".rm-ring")!.style.getPropertyValue("--l1"));
  assert.match(light, /^#[0-9a-f]{6}$/i);
  await s.close();
});
