// A chat in its own window: a real press on its title renames it, also while an answer is being written.
import test from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";

test.after(closeBrowser);

type Keys = { keyboard: { type(t: string): Promise<void> }; screenshot(o: { path: string }): Promise<unknown> };

for (const [width, theme] of [[1440, "light"], [1000, "dark"]] as const) {
  test("pressing the window's title renames the chat, at " + width, async () => {
    const s = await openSurface("shell", { now: "2026-12-17T09:00:00Z", size: { width, height: 800 }, theme });
    const page = s.page as unknown as Keys;
    await s.click('[data-act="search"]');
    await s.page.fill(".x7-palq", "Otto");
    await s.page.waitForFunction((() => document.querySelectorAll(".pal-r:not(.ask)").length === 1) as () => unknown);
    await s.page.press(".x7-palq", "Enter");
    await s.waitFor(".v2-room .rm-comp");
    await s.waitFor("button.x7-retitle");
    assert.equal(await s.count('.sg-ph [data-act="more"]'), 0, "one menu with three dots, not two");
    await s.click("button.x7-retitle");
    await s.waitFor("#rm-cmname");
    await page.keyboard.type("Morning");
    for (let i = 0; i < 4; i++) await s.advance(400);
    await page.keyboard.type(" calls");
    if (process.env.PICS) await page.screenshot({ path: process.env.PICS + "/pill-" + width + "-" + theme + ".png" });
    await s.press("#rm-cmname", "Enter");
    await s.advance(100);
    assert.equal(await s.count("#rm-cmname"), 0, "Enter saves and puts the panel away");
    assert.deepEqual(s.errors(), []);
    await s.close();
  });
}
