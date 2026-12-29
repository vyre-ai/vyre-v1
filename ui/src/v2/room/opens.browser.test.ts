// The window a first message stands in while its chat is found, in a real browser: nothing breaks and nothing claims to have failed.
// @reads /ui/src/v2/room/index.ts
// @reads /ui/src/v2/room/room.ts
import test from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";

test.after(closeBrowser);

test("the chat that is not found yet draws without an error, and does not say it failed", async () => {
  const s = await openSurface("room", { id: "c:new", size: { width: 900, height: 760 } });
  await s.waitFor(".rm-comp .field");
  assert.deepEqual(s.errors(), []);
  assert.ok(!(await s.text()).includes("This did not open"));
  await s.close();
});

test("on the very first message the window already shows your words", async () => {
  const s = await openSurface("room", { id: "c:new", waiting: "where are the orders", size: { width: 900, height: 760 } });
  await s.waitFor(".rm-comp .field");
  assert.ok((await s.text()).includes("where are the orders"), "the window says: " + (await s.text()).slice(0, 200));
  await s.close();
});

test("a chat you already have shows your words while nothing is known of you yet", async () => {
  const s = await openSurface("room", { id: "c:thr_mine", waiting: "and the spring orders", waitingThread: "thr_mine", data: "nomaps", size: { width: 900, height: 760 } });
  await s.waitFor(".rm-comp .field");
  assert.ok((await s.text()).includes("and the spring orders"), "the window says: " + (await s.text()).slice(0, 200));
  await s.close();
});
