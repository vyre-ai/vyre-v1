// "1 of 3" when more wait: a newer request joins the count and never takes the place of the one in front.
// @reads /ui/src/v2/room/room.css
import assert from "node:assert/strict";
import test from "node:test";
import { closeBrowser, openSurface } from "../harness/browser.ts";
import type { Opened } from "../harness/browser.ts";

test.after(closeBrowser);

async function open(chat: string, first: string): Promise<Opened> {
  const s = await openSurface("room", { view: "room", id: "c:th_hold_" + chat });
  await s.waitFor(first);
  await s.advance(900);
  return s;
}
const add = async (s: Opened, chat: string, name: string): Promise<void> => {
  await s.page.evaluate(([c, n]) => window.__v2.provider!.act("room.hold.add", { thread: "th_hold_" + c, name: n }), [chat, name] as const);
  await s.page.waitForTimeout(300);
  await s.advance(900);
};
const count = (s: Opened): Promise<string> => s.text(".rm-asknav .n");
const front = (s: Opened): Promise<string> => s.text(".rm-ask.open");

test("more like the one in front join the count, and it stays as it was", async () => {
  const s = await open("nogroup", ".askc[data-ask]");
  assert.equal(await count(s), "1 of 3");
  const was = await front(s);
  await add(s, "nogroup", "luis");
  assert.equal(await count(s), "1 of 4");
  assert.equal(await front(s), was);
  await add(s, "nogroup", "amy");
  assert.equal(await count(s), "1 of 4");
  assert.equal(await front(s), was);
  assert.equal(await s.count(".askgroup .gitem"), 2);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("a request moved to with the arrows stays in front when another arrives", async () => {
  const s = await open("nogroup", ".askc[data-ask]");
  await s.page.locator("#rm-asknext").click();
  await s.waitFor('.rm-asknav .n:text-is("2 of 3")');
  const was = await front(s);
  await add(s, "nogroup", "late");
  assert.equal(await count(s), "2 of 4");
  assert.equal(await front(s), was);
  await s.close();
});
