// The time under my own message shows only when I am on that message.
// @reads /ui/src/v2/room/room.css
import test from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";

test.after(closeBrowser);

test("my own message has no time until the pointer is on it", async () => {
  const s = await openSurface("room", { id: "web", theme: "light" });
  await s.waitFor(".msg.mine .rm-at");
  const seen = () => s.page.evaluate(() => getComputedStyle(document.querySelector(".msg.mine .rm-at")!).opacity);
  assert.equal(await seen(), "0");
  await s.page.hover(".msg.mine .bub");
  await s.page.waitForFunction(() => getComputedStyle(document.querySelector(".msg.mine .rm-at")!).opacity === "1");
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("on a phone a tap on my own message shows its time", async () => {
  const s = await openSurface("room", { id: "web", theme: "light", size: { width: 390, height: 844 }, touch: true });
  await s.waitFor(".msg.mine .rm-at");
  const seen = () => s.page.evaluate(() => getComputedStyle(document.querySelector(".msg.mine .rm-at")!).opacity);
  assert.equal(await seen(), "0");
  await s.page.tap(".msg.mine .bub");
  await s.page.waitForFunction(() => getComputedStyle(document.querySelector(".msg.mine .rm-at")!).opacity === "1");
  assert.deepEqual(s.errors(), []);
  await s.close();
});
