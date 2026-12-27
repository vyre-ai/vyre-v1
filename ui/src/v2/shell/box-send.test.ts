// Send, remove-a-file and Add of the box on Home answer only presses inside that box. A chat or a board has buttons with the same names, and a press there is theirs alone.
// Skips with a message when the box has no Chromium.
// @reads /ui/src/v2/shell/tests/harness-entry.ts
// @reads /ui/src/v2/shell/tests/shoot.ts
import assert from "node:assert/strict";
import { t, withShell } from "./tests/shell-kit.ts";

t("Send inside an open chat leaves the words waiting on Home alone", () =>
  withShell(async (h) => {
    await h.page.fill(".sg-dockbar .x7-field", "words for later");
    await h.page.click(".x7-panel[data-id=\"calls\"] .x7-pn");
    await h.page.waitForSelector("[data-stub=room]");
    /* the chat draws its own Send, under the same name as the shell box */
    await h.page.$eval("[data-stub=room]", (el) => el.insertAdjacentHTML("beforeend", "<button data-act=\"send\">chat send</button><button data-act=\"drop-file\" data-k=\"0\">chat drop</button>"));
    const before = await h.page.evaluate(() => window.__shell.log.length);
    await h.page.dispatchEvent("[data-stub=room] [data-act=send]", "click");
    await h.page.dispatchEvent("[data-stub=room] [data-act=drop-file]", "click");
    const after = await h.page.evaluate((n) => ({ said: window.__shell.log.slice(n).filter((l) => l.startsWith("say ")), words: document.querySelector<HTMLTextAreaElement>(".sg-dockbar .x7-field")!.value, open: !!document.querySelector("[data-stub=room]") }), before);
    assert.deepEqual(after.said, [], "nothing from the Home box was handed to the chat");
    assert.equal(after.words, "words for later");
    assert.ok(after.open, "the chat stays open");
  }));
