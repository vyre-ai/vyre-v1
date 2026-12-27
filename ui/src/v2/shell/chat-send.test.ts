// Words waiting in the box on Home stay there when Send is pressed in a chat: only the chat's words go.
// @reads ui/src/v2/shell/events.ts ui/src/v2/room/index.ts
import test from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";

test.after(closeBrowser);

const WAITING = "words waiting on Home";

for (const width of [1440, 420] as const) {
  test("the real Send of a project chat, a thread and a direct chat leaves Home alone, at " + width, async () => {
    const s = await openSurface("shell", { now: "2026-12-17T09:00:00Z", size: { width, height: 800 }, theme: "light" });
    try {
      await s.page.fill(".sg-dockbar .x7-field", WAITING);
      const press = async (say: string): Promise<void> => {
        await s.waitFor(".v2-room #rm-field");
        await s.page.fill(".v2-room #rm-field", say);
        await s.click(".v2-room .rm-comp [data-act=\"send\"]");
        await s.advance(600);
        assert.ok(await s.page.$(".v2-room #rm-field"), "the chat stays open after " + say);
        const box = await s.page.evaluate<string>((() => (document.querySelector(".sg-dockbar .x7-field") as HTMLTextAreaElement).value) as () => string);
        assert.equal(box, WAITING);
      };
      await s.click(".x7-panel[data-id=\"calls\"] .x7-pn");
      await press("for the project");
      /* at phone width the list of threads is put away, and a thread uses the same writing box */
      if (width === 1440) {
        await s.click(".v2-room [data-act=\"thread-new\"]");
        await s.advance(600);
        await press("for a new thread");
      }
      await s.click("[data-act=\"search\"]");
      await s.page.fill(".x7-palq", "Otto");
      await s.page.waitForFunction((() => document.querySelectorAll(".pal-r:not(.ask)").length === 1) as () => unknown);
      await s.page.press(".x7-palq", "Enter");
      await s.waitFor(".x7-path [data-act=\"crumb-agent\"]");
      await press("for Otto");
    } finally {
      await s.close();
    }
  });
}
