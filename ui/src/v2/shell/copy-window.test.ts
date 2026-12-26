// "Copy context" inside the computer window: the button must be seen and pressable there, not only in a chat mounted alone.
// @reads /ui/src/v2/shell/shell.css
// @reads /ui/src/v2/shell/footer.css
import assert from "node:assert/strict";
import test from "node:test";
import { closeBrowser, openSurface } from "../harness/browser.ts";
import { closeBrowser as closeShellBrowser, haveBrowser } from "./tests/harness.ts";

const ok = await haveBrowser();
test.after(async () => { await closeShellBrowser(); await closeBrowser(); });
const PRESS = `.v2-room button[aria-label="Copy context"]`;
/** What is on top where the button is drawn: the button itself, or nothing a person can press. */
const onTop = `(() => { const b = document.querySelector(".v2-room .rm-copy"); if (!b) return "no button"; const r = b.getBoundingClientRect(); if (!r.width) return "hidden"; return b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)) ? "seen" : "covered"; })()`;

for (const width of [1440, 1000])
  for (const [name, open] of [["a project chat", ".x7-panel .x7-pn"], ["a chat with an agent", "agent"]] as const)
    test(`${name}, ${width} wide: the copy button is there and copies`, { skip: ok ? false : "no Chromium on this machine" }, async () => {
      const s = await openSurface("shell", { now: "2026-12-17T09:00:00Z", size: { width, height: 800 } });
      try {
        await s.page.evaluate(() => { Object.defineProperty(navigator, "clipboard", { configurable: true, value: { write: async () => {}, writeText: async () => {} } }); });
        if (open === "agent") {
          await s.click('[data-act="search"]');
          await s.page.fill(".x7-palq", "Otto");
          await s.page.waitForFunction((() => document.querySelectorAll(".pal-r:not(.ask)").length === 1) as () => unknown);
          await s.page.press(".x7-palq", "Enter");
        }
        else await s.click(open);
        await s.waitFor(".v2-room .rm-comp");
        await new Promise((r) => setTimeout(r, 600));
        assert.equal(await s.page.evaluate<string>(onTop), "seen");
        await s.click(PRESS);
        await s.waitFor(".v-cpop");
        assert.match(await s.text(".v-cpop"), /Copied/);
        assert.deepEqual(s.errors(), []);
      } finally {
        await s.close();
      }
    });
