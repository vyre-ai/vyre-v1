// Only one thing stands beside a chat: with another window open next to it, the work panel is not drawn inside the chat.
import assert from "node:assert/strict";
import test from "node:test";
import { closeBrowser } from "../harness/browser.ts";
import { open, PRESS_SIDE } from "./tests/side-kit.ts";

test.after(closeBrowser);

test("another window beside the chat closes the work panel, and it comes back when that window closes", { timeout: 60_000 }, async () => {
  const s = await open({ motion: false });
  // the room stands in a window of the app, as the shell puts it
  await s.page.evaluate(() => {
    const room = document.querySelector<HTMLElement>(".v2-room")!;
    const mount = room.parentElement!;
    const panes = document.createElement("div");
    panes.className = "sg-panes";
    panes.style.cssText = "display:flex;height:100%;width:100%";
    const pane = document.createElement("article");
    pane.className = "sg-pane";
    pane.style.cssText = "flex:1;min-width:0;position:relative";
    mount.appendChild(panes);
    panes.appendChild(pane);
    pane.appendChild(room);
  });
  const rows = () => s.count(".rm-conv .wr-item");
  /** The buttons that would open the side, counted with the panel of the three dots open, where that button is now. */
  const offered = async (): Promise<number> => {
    await s.click('.rm-head [data-act="cmopen"]');
    await s.waitFor(".rm-chat");
    const n = await s.count('[data-act="work-side"]');
    await s.click('.rm-head [data-act="cmopen"]');
    assert.equal(await s.count(".rm-chat"), 0);
    return n;
  };
  await s.page.evaluate(PRESS_SIDE);
  await s.page.waitForSelector(".v2 .wr-side");
  const rowsOpen = await rows();
  const buttons = await offered();
  assert.equal(buttons, 1);
  await s.page.evaluate(() => {
    const other = document.createElement("article");
    other.className = "sg-pane";
    other.style.cssText = "flex:1;min-width:0";
    document.querySelector(".sg-panes")!.appendChild(other);
  });
  await s.page.waitForFunction(() => !document.querySelector(".v2 .wr-side"), null, { timeout: 5000 });
  assert.equal(await offered(), 0, "no button that would open it inside the chat");
  assert.equal((await rows()) > rowsOpen, true, "the work is still listed under the chat");
  await s.page.evaluate(() => document.querySelectorAll(".sg-panes > .sg-pane")[1]!.remove());
  await s.page.waitForSelector(".v2 .wr-side", { timeout: 5000 });
  assert.equal(await offered(), buttons);
  assert.deepEqual(s.errors(), []);
  await s.close();
});
