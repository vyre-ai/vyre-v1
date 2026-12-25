// A line under a message (Opened, Continued from) with a long name ends in three dots inside the chat, on a phone too.
// @reads /ui/src/v2/room/index.ts
// @reads /ui/src/v2/room/room.css
import test from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";

test.after(closeBrowser);

test("a long file name in a line stays inside a phone-wide chat", async () => {
  const s = await openSurface("room", { id: "web", size: { width: 420, height: 860 } });
  await s.waitFor("button.ref");
  const over = await s.page.evaluate(() => {
    const line = document.querySelector<HTMLElement>("button.ref")!;
    const name = line.querySelector<HTMLElement>("em")!;
    name.textContent = "Opened Quarterly pipeline report for the dental clinics in the north region, final version 3.xlsx";
    return line.getBoundingClientRect().right - line.parentElement!.getBoundingClientRect().right;
  });
  assert.ok(over <= 0.5, `the line sticks out by ${over}px`);
  assert.deepEqual(s.errors(), []);
  await s.close();
});
