// The offer after a yes: it stands where the card was, and either button says what is true then.
// @reads /ui/src/v2/room/room.css
import assert from "node:assert/strict";
import test from "node:test";
import { closeBrowser, openSurface } from "../harness/browser.ts";
import type { Opened } from "../harness/browser.ts";

test.after(closeBrowser);

const calls = async (s: Opened, name: string): Promise<{ input?: unknown }[]> => (await s.calls()).filter((c) => c.name === name) as { input?: unknown }[];

async function allowed(): Promise<Opened> {
  const s = await openSurface("room", { view: "room", id: "c:th_hold_offer" });
  await s.waitFor("[data-act=answer][data-answer=yes]");
  await s.advance(700);
  await s.page.click("[data-act=answer][data-answer=yes]");
  await s.waitFor("[data-sendoffer]");
  // a card that slid into the place of the one just pressed takes no press for a moment
  await s.advance(900);
  return s;
}

test("after a yes the chat offers to send by itself, and a press says so", async () => {
  const s = await allowed();
  assert.match(await s.text("[data-sendoffer]"), /without asking\?/);
  await s.page.click("[data-sendoffer] button.do");
  await s.waitFor("[data-sendoffer]:not(:has(button))");
  assert.match(await s.text("[data-sendoffer]"), /now sends to lee@acme\.test without asking, in this chat/);
  assert.equal((await calls(s, "room.offer.answer")).length, 1);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("Keep asking says it keeps asking", async () => {
  const s = await allowed();
  await s.page.click("[data-sendoffer] button.undo");
  await s.waitFor("[data-sendoffer]:not(:has(button))");
  assert.match(await s.text("[data-sendoffer]"), /keeps asking/);
  await s.close();
});
