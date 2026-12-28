// Connecting a service in the chat, in a real browser: a refused key leaves the card with the box empty, Not now leaves a line that opens it again, and a good key closes it.
import test from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";

test.after(closeBrowser);
const BOX = ".askc input[data-secret]";

test("a wrong key, Not now, Connect again and a good key, all in the chat", async () => {
  const s = await openSurface("room", { view: "room", id: "c:th_connect" });
  await s.waitFor(BOX);
  await s.fill(BOX, "bad_typed");
  await s.press(BOX, "Enter");
  await s.waitFor('.askc [role="alert"]');
  assert.match(await s.text(), /Stripe didn't accept this key/);
  await s.click('.askc [data-answer="no"]');
  await s.page.waitForFunction(() => !document.querySelector(".askc"));
  assert.match(await s.text(), /Stripe is not connected/);
  await s.click('.ref [data-key="again"]');
  await s.waitFor(BOX);
  assert.equal(await s.page.evaluate((b: string) => document.querySelector<HTMLInputElement>(b)!.value, BOX), "", "a key that was typed before is gone");
  await s.fill(BOX, "sk_live_typed");
  assert.equal(await s.page.evaluate(() => document.documentElement.outerHTML.includes("sk_live_typed")), false);
  await s.click('.askc [data-answer="yes"]');
  await s.page.waitForFunction(() => !document.querySelector(".askc"));
  assert.match(await s.text(), /Stripe is connected/);
  assert.deepEqual(s.errors(), []);
  await s.close();
});
