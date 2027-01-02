// Renaming a chat from its title bar (the three dots, then Rename), with a real mouse and keyboard, while an answer is being written: the half-typed name survives every redraw.
import test from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface, type Opened } from "../harness/browser.ts";

test.after(closeBrowser);

const renames = async (s: Opened): Promise<unknown[]> => (await s.calls()).filter((c) => c.name === "chatmenu.rename").map((c) => (c.input as { title: string }).title);
const open = async (s: Opened): Promise<void> => {
  await s.click('.rm-head [data-act="cmopen"]');
  await s.click('.rm-chat [data-act="cmact"][data-k="rename"]');
  await s.waitFor("#rm-cmname");
};
/** The same field under the name of a one-to-one chat: pressing the name opens it, and leaving it saves. */
const openUnderTitle = async (s: Opened): Promise<void> => {
  await s.click(".rm-head .rm-proj.solo");
  await s.waitFor("#rm-cmname");
};
const field = (s: Opened): Promise<{ text: string; focused: boolean } | null> =>
  s.page.evaluate(() => {
    const i = document.querySelector<HTMLInputElement>("#rm-cmname");
    return i && { text: i.value, focused: document.activeElement === i };
  });

test("a name half typed stays while an answer streams, and Enter saves it once", async () => {
  const s = await openSurface("room", { size: { width: 1280, height: 760 } });
  await s.waitFor(".rm-head .rm-thread");
  await s.say("Tell me how the calls went");
  await open(s);
  await s.page.evaluate(() => void 0);
  await (s.page as unknown as { keyboard: { type(t: string): Promise<void> } }).keyboard.type("Launch");
  for (let i = 0; i < 5; i++) await s.advance(400);
  assert.deepEqual(await field(s), { text: "Launch", focused: true });
  await (s.page as unknown as { keyboard: { type(t: string): Promise<void> } }).keyboard.type(" plan");
  await s.press("#rm-cmname", "Enter");
  await s.advance(100);
  assert.deepEqual(await renames(s), ["Launch plan"]);
  assert.equal(await s.count("#rm-cmname"), 0);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("pressing somewhere else saves once, Escape saves nothing", async () => {
  const s = await openSurface("room", { view: "room", id: "c:th_key", size: { width: 560, height: 760 } });
  await s.waitFor(".rm-head .rm-proj.solo");
  await openUnderTitle(s);
  await s.fill("#rm-cmname", "Thrown away");
  await s.press("#rm-cmname", "Escape");
  assert.equal(await s.count("#rm-cmname"), 0);
  assert.deepEqual(await renames(s), []);
  await openUnderTitle(s);
  await s.fill("#rm-cmname", "Kept");
  await s.click("#rm-field");
  await s.advance(100);
  assert.deepEqual(await renames(s), ["Kept"]);
  assert.equal(await s.count("#rm-cmname"), 0);
  assert.deepEqual(s.errors(), []);
  await s.close();
});
