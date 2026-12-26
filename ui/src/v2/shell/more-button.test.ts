// The "More" button in a window's head, in a real browser: it opens a short list, and a press opens the old page for that job.
// Skips with a message when the box has no Chromium.
// @reads /ui/src/v2/shell/tests/harness-entry.ts
import assert from "node:assert/strict";
import { t, texts, withShell } from "./tests/shell-kit.ts";

const mail = { "test.older": ["calendar"] };

t("a window with old jobs has More next to Minimise; a press on a line opens that job's page", () =>
  withShell(async (h) => {
    await h.page.click('.x7-panel[data-id="calls"] .x7-pn');
    await h.page.evaluate(() => window.__shell.ctxOf["room"]?.onOpen({ kind: "mail" }));
    const labels = await h.page.$$eval(".sg-pane[data-kind=mail] .sg-ph button", (b) => b.map((x) => x.getAttribute("aria-label")));
    assert.deepEqual(labels.filter((l) => l === "More" || l === "Minimise"), ["More", "Minimise"]);
    await h.page.click(".sg-pane[data-kind=mail] .x7-mb");
    assert.deepEqual(await texts(h, ".x7-more [role=menuitem]"), ["Write a new mail", "Call a number"]);
    assert.deepEqual(await texts(h, ".x7-moreoff"), ["There is more to do on a computer."]);
    await h.page.click(".sg-pane[data-kind=mail] .x7-mb");
    assert.equal(await h.page.$$eval(".x7-more", (e) => e.length), 0, "a second press puts it away");
    await h.page.click(".sg-pane[data-kind=mail] .x7-mb");
    await h.page.keyboard.press("ArrowDown");
    await h.page.keyboard.press("Enter");
    assert.ok((await h.page.evaluate(() => window.__shell.log)).includes("older dial"));
    assert.equal(await h.page.$$eval(".x7-more", (e) => e.length), 0);
  }, { reads: mail }));
