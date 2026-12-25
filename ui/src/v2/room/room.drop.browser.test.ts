// The layer that says where a dragged file goes stays on the chat while the chat redraws itself, as it does with every word an agent writes.
import test from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";

test.after(closeBrowser);

test("the drop layer is still there right after the chat redraws", async () => {
  const h = await openSurface("room", { size: { width: 1000, height: 800 } });
  try {
    await h.page.waitForSelector(".rm-comp");
    const seen = await h.page.evaluate(() => {
      const root = document.querySelector(".v2-room") as HTMLElement;
      const drag = new DataTransfer();
      drag.items.add(new File(["x"], "a.txt"));
      root.querySelector(".rm-comp")?.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: drag }));
      const before = root.querySelectorAll(".v2-drop").length;
      const drawn = (): string => root.querySelector("#rm-scroll")?.textContent ?? "";
      const was = drawn();
      (window as unknown as { __v2: { surface: { say(t: string): boolean } } }).__v2.surface.say("hello");
      return { before, redrawn: drawn() !== was, after: root.querySelectorAll(".v2-drop").length };
    });
    assert.deepEqual(seen, { before: 1, redrawn: true, after: 1 });
    assert.deepEqual(h.errors(), []);
  } finally {
    await h.close();
  }
});
