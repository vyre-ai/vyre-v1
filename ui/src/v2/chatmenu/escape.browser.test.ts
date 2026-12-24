// Escape closes the chat's menu wherever the focus is, on the computer and on the phone.
import test from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";

test.after(closeBrowser);

const away = "document.activeElement.blur(); document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))";

test("computer: Escape with the focus outside the room closes the menu", async () => {
  const s = await openSurface("room", { size: { width: 1280, height: 760 } });
  await s.waitFor("[data-act=cmopen]");
  await s.click("[data-act=cmopen]");
  await s.waitFor(".rm-chat");
  await s.page.evaluate(away);
  assert.equal(await s.count(".rm-chat"), 0);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("phone: Escape with the focus outside the screen closes the menu", async () => {
  const s = await openSurface("phone", { view: "thread", id: "calls:v3", size: { width: 390, height: 760 } });
  await s.waitFor("[data-a=chatmenu]");
  await s.click("[data-a=chatmenu]");
  await s.waitFor("[aria-label='Chat options'].bs");
  await s.page.evaluate(away);
  assert.equal(await s.count("[aria-label='Chat options'].bs"), 0);
  assert.deepEqual(s.errors(), []);
  await s.close();
});
