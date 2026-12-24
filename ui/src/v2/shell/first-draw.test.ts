// A link to one place (a reload, a pasted address) opens that place without waiting for what only the rest of the shell shows.
// Skips with a message when the box has no Chromium.
// @reads /ui/src/v2/shell/tests/harness-entry.ts
// @reads /ui/src/v2/shell/tests/shoot.ts
import assert from "node:assert/strict";
import { t, withShell } from "./tests/shell-kit.ts";

const later = ["shell.checklist", "shell.email", "shell.away.state", "shell.account", "shell.spaces", "shell.count.running", "shell.count.needs", "shell.count.messages", "shell.asks"];

t("a project link opens its window while the rest of the shell is still unanswered", () =>
  withShell(
    async (h) => {
      await h.page.waitForSelector(".sg-pane[data-key='room.calls']");
      assert.deepEqual(await h.page.evaluate(() => window.__shell.log), ["mount room"], "opened once");
    },
    { place: "p/calls", reads: Object.fromEntries(later.map((q) => [q, "test.never"])) },
  ));
