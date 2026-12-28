// A finger held on a file opens what a right click opens: a phone has no right button.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";

after(closeBrowser);
const website = async () => {
  const s = await openSurface("files", { view: "", now: "2026-12-17T09:00:00Z", size: { width: 390, height: 780 } });
  await s.waitFor(".fd .pk");
  await s.click(".fo[data-name=\"Website\"]");
  await s.click(".fcall");
  await s.waitFor(".fc[data-name=\"Pricing page\"]");
  return s;
};
type S = Awaited<ReturnType<typeof website>>;
const TILE = ".col [data-a=\"open\"][data-name=\"Pricing page\"]";
const finger = (s: S, type: string, pointerType = "touch", dy = 0) =>
  s.page.evaluate(`{ const t = document.querySelector(${JSON.stringify(TILE)}); const r = t.getBoundingClientRect(); t.dispatchEvent(new PointerEvent("${type}", { bubbles: true, pointerType: "${pointerType}", clientX: r.x + 40, clientY: r.y + 40 + ${dy} })); }`);
const lift = async (s: S) => {
  await finger(s, "pointerup");
  await s.page.evaluate(`document.querySelector(${JSON.stringify(TILE)})?.click()`);
};

test("a held finger opens the menu, and lifting it does not open the file", async () => {
  const s = await website();
  await finger(s, "pointerdown");
  await s.advance(600);
  await s.page.locator(".mn7 [role=menuitem]", { hasText: "Share" }).waitFor();
  await lift(s);
  assert.equal(await s.page.locator(".mn7").count(), 1);
  assert.equal(await s.page.locator(".cr h1").innerText(), "Website");
  assert.equal((await s.events()).filter((e) => e.open).length, 0);
  assert.deepEqual(s.errors(), []);
  await s.page.close();
});

test("a tap, a finger that scrolls, and a held mouse open no menu", async () => {
  const s = await website();
  await finger(s, "pointerdown");
  await s.advance(100);
  await finger(s, "pointerup");
  await s.advance(600);
  await finger(s, "pointerdown");
  await finger(s, "pointermove", "touch", 30);
  await s.advance(600);
  await finger(s, "pointerdown", "mouse");
  await s.advance(600);
  assert.equal(await s.page.locator(".mn7").count(), 0);
  await s.page.close();
});
