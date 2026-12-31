// A reminder that goes off says so on whatever page is open, not only as a number in the bar. In a real browser.
// @reads /ui/src/v2/shell/tests/harness-entry.ts /ui/src/v2/shell/reminders.ts
import assert from "node:assert/strict";
import type { Harness } from "./tests/harness.ts";
import { t, texts, withShell } from "./tests/shell-kit.ts";

const plants = { id: "ntf_1", title: "Reminder: Water the plants", taskId: "tsk_1" };
const rent = { id: "ntf_2", title: "Reminder: Pay the rent", taskId: "tsk_2" };
const ask = (id: string) => ({ id, project: "", agent: { id: "a", name: "Mira" }, title: id, body: "" });
const reads = (items: unknown[], more: Record<string, unknown> = {}) => ({ "shell.projects": [], "shell.screens": null, "shell.asks": [ask("tsk_1")], "shell.count.needs": { count: 1 }, "shell.reminders": { items }, ...more });
const seen = (h: Harness) => h.page.evaluate(() => window.__shell.acts.filter((a) => a.a === "shell.reminder.seen").map((a) => a.input));
/** The server tells whoever watches, as it does when something changes. */
const push = (h: Harness) => h.page.evaluate(() => void window.__shell.data.act("shell.away", undefined as never));
const line = (h: Harness) => texts(h, ".x7-remind span");

t("a reminder that goes off while the page is open is said on it", () =>
  withShell(
    async (h) => {
      assert.deepEqual(await line(h), []);
      await push(h);
      await h.page.waitForSelector(".x7-remind");
      assert.deepEqual(await line(h), ["Reminder: Water the plants"]);
      assert.equal(await h.page.$eval(".x7-remind", (e) => e.getAttribute("role")), "status", "a screen reader hears it");
    },
    { reads: reads([], { "test.push shell.away": { "shell.reminders": { items: [plants] } } }) },
  ));

t("closing it marks it seen, the next one is said, and the closed one does not come back", () =>
  withShell(
    async (h) => {
      await h.page.waitForSelector(".x7-remind");
      assert.deepEqual(await line(h), ["Reminder: Water the plants · 1 more"]);
      await h.page.click('[data-act="remind-x"]');
      assert.deepEqual(await seen(h), [{ id: "ntf_1" }]);
      assert.deepEqual(await line(h), ["Reminder: Pay the rent"]);
      /* the server's list may still hold the closed one for a moment */
      await push(h);
      await h.page.waitForTimeout(50);
      assert.deepEqual(await line(h), ["Reminder: Pay the rent"]);
    },
    { reads: reads([plants, rent], { "test.push shell.away": { "shell.reminders": { items: [plants, rent] } } }) },
  ));

t("Show opens what needs you and marks the reminder seen", () =>
  withShell(
    async (h) => {
      await h.page.click('[data-act="remind-show"]');
      await h.page.waitForSelector(".sg-tray");
      assert.deepEqual(await seen(h), [{ id: "ntf_1" }]);
      assert.deepEqual(await line(h), []);
    },
    { reads: reads([plants]) },
  ));

t("a reminder whose task is done goes away by itself", () =>
  withShell(
    async (h) => {
      await h.page.waitForSelector(".x7-remind");
      await push(h);
      await h.page.waitForFunction(() => !document.querySelector(".x7-remind"));
      assert.deepEqual(await seen(h), [{ id: "ntf_1" }]);
    },
    { reads: reads([plants], { "test.push shell.away": { "shell.asks": [] } }) },
  ));

t("another message on the page does not take the reminder away", () =>
  withShell(
    async (h) => {
      await h.page.waitForSelector(".x7-remind");
      await h.page.click('.x7-pask [data-act="missed-close"]');
      await h.page.click('[data-act="missed-end"]');
      await h.page.waitForSelector(".x7-askn:not(.x7-remind)");
      assert.deepEqual(await line(h), ["Reminder: Water the plants"]);
    },
    {
      reads: reads([plants], { "shell.projects": [{ id: "g_late", projectId: "g_late", short: "Book 10", title: "Book 10 demo calls", team: [], num: "4", of: "of 10", trend: "Missed", line: "", spent: 0, running: 0, missed: true }], "shell.pause": { may: true, missed: true, draft: false, live: false, paused: false, by: "", at: 0, budget: false } }),
      fail: ["shell.close"],
    },
  ));
