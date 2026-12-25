// A link to one place (a reload, a pasted address) opens that place without waiting for what only the rest of the shell shows, and Home draws its cards without waiting for what stands beside them.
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

/* the top line, the account menu, Away, the Dashboard tab and the money: each is put in place when it comes */
const beside = ["shell.email", "shell.away.state", "shell.account", "shell.spaces", "shell.count.running", "shell.count.messages", "shell.dashboard", "shell.spend"];

t("Home draws its cards, with the questions that wait, while what stands beside them is still unanswered", () =>
  withShell(
    async (h) => {
      await h.page.waitForSelector('.x7-screen[data-s="0"] .x7-wg.p');
      assert.equal(await h.page.$$eval(".x7-panel.blocked", (e) => e.length), 2);
      assert.equal(await h.page.$eval(".sg-space span", (e) => e.textContent), "Northwind");
    },
    { reads: Object.fromEntries(beside.map((q) => [q, "test.never"])) },
  ));

t("while the spend log cannot answer, the goals' own figures stay", () =>
  withShell(
    async (h) => {
      const word = await h.page.waitForSelector('.x7-wg[data-w="p:web"] .x7-c2n i.tr[title]');
      assert.equal(await word.getAttribute("title"), "$64 of $200 spent so far");
    },
    { fail: ["shell.spend"] },
  ));
