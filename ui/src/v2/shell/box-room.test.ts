// The message box never lies over an open window, also when what is typed takes several lines.
// Skips with a message when the box has no Chromium.
// @reads /ui/src/v2/shell/tests/harness-entry.ts
// @reads /ui/src/v2/shell/tests/shoot.ts
import assert from "node:assert/strict";
import type { Harness } from "./tests/harness.ts";
import { t, withShell } from "./tests/shell-kit.ts";

const gap = (h: Harness) => h.page.evaluate(() => Math.round(document.querySelector(".sg-dockbar .sg-comp")!.getBoundingClientRect().top - Math.max(...Array.from(document.querySelectorAll(".sg-pane"), (e) => e.getBoundingClientRect().bottom))));

t("an open window ends above the message box as the box grows", () =>
  withShell(async (h) => {
    /* a tool alone keeps the floating box: a project's conversation with Mail beside it, then the conversation closed */
    await h.page.click('.x7-panel[data-id="calls"] .x7-pn');
    await h.page.evaluate(() => window.__shell.ctxOf["room"]?.onOpen({ kind: "mail" }));
    await h.page.click('.sg-pane[data-kind=room7] [data-act="close"]');
    await h.page.waitForSelector(".sg-dockbar:not([hidden]) .sg-comp");
    /* the window that was closed goes away by itself: the one left is measured once it has its place */
    const clear = () => h.page.waitForFunction(() => {
      const box = document.querySelector(".sg-dockbar .sg-comp")!.getBoundingClientRect();
      return Array.from(document.querySelectorAll(".sg-pane")).every((e) => e.getBoundingClientRect().bottom <= box.top);
    }, undefined, { timeout: 4000 });
    await clear().catch(async () => assert.fail(`at rest the box lies ${-(await gap(h))}px over the window`));
    await h.page.fill(".sg-dockbar .x7-field", "one\ntwo\nthree\nfour\nfive");
    await h.page.waitForFunction(() => {
      const box = document.querySelector(".sg-dockbar .sg-comp")!.getBoundingClientRect();
      return Array.from(document.querySelectorAll(".sg-pane")).every((e) => e.getBoundingClientRect().bottom <= box.top);
    }, undefined, { timeout: 4000 }).catch((e: Error) => assert.fail(`with five lines the box stays over the window: ${e.message}`));
    assert.ok((await gap(h)) >= 0, `with five lines the box lies ${-(await gap(h))}px over the window`);
  }));
