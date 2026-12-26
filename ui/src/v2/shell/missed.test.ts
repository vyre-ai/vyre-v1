// A goal that missed its date waits for its owner on Home: a new date, or close. In a real browser.
// @reads /ui/src/v2/shell/tests/harness-entry.ts
import assert from "node:assert/strict";
import { endOf } from "../missed.ts";
import type { Harness } from "./tests/harness.ts";
import { t, texts, withShell } from "./tests/shell-kit.ts";

const late = { id: "g_late", projectId: "g_late", short: "Book 10", title: "Book 10 demo calls", team: [], num: "4", of: "of 10", trend: "Missed", line: "", spent: 0, running: 0, missed: true };
const reads = (may: boolean) => ({ "shell.projects": [late], "shell.screens": null, "shell.asks": [], "shell.count.needs": { count: 0 }, "shell.pause": { may, missed: true, draft: false, live: false, paused: false, by: "", at: 0, budget: false } });
const acts = (h: Harness, name: string) => h.page.evaluate((n) => window.__shell.acts.filter((a) => a.a === n).map((a) => a.input), name);
const sent = (h: Harness, name: string) => h.page.waitForFunction((n) => window.__shell.acts.some((a) => a.a === n), name);
const focused = (h: Harness) => h.page.evaluate(() => (document.activeElement as HTMLElement | null)?.textContent);

t("a missed goal needs its owner: Home counts it, and New date moves it to the end of the day that was picked", () =>
  withShell(
    async (h) => {
      assert.match((await texts(h, ".x7-say"))[0] ?? "", /^One thing needs you\./);
      assert.deepEqual(await texts(h, ".x7-pask b"), ["Missed its date"]);
      await h.page.click('.x7-pask [data-act="missed-date"]');
      const day = await h.page.$eval(".x7-mday", (e) => [(e as HTMLInputElement).value, (e as HTMLInputElement).min, document.activeElement === e] as const);
      assert.ok(day[0] > day[1], "it starts on a day that is still to come");
      assert.equal(day[2], true, "the day has the focus");
      await h.page.fill(".x7-mday", "2099-03-04");
      await h.page.press(".x7-mday", "Enter");
      await sent(h, "shell.extend");
      assert.deepEqual(await acts(h, "shell.extend"), [{ id: "g_late", deadline: endOf("2099-03-04") }]);
      await h.page.waitForFunction(() => !document.querySelector(".x7-missed"));
      assert.equal((await texts(h, ".x7-say"))[0], "Nothing needs you.");
      assert.equal(await h.page.$$eval(".sg-pane", (e) => e.length), 0, "nothing of this opens the goal");
    },
    { reads: reads(true) },
  ));

t("Close asks once first, with the focus on Keep it, and only Close it closes", () =>
  withShell(
    async (h) => {
      await h.page.click('.x7-pask [data-act="missed-close"]');
      assert.match((await texts(h, ".x7-msay"))[0] ?? "", /can't be undone/);
      assert.equal(await focused(h), "Keep it");
      await h.page.keyboard.press("Enter");
      assert.equal(await focused(h), "Close");
      assert.deepEqual(await acts(h, "shell.close"), []);
      await h.page.keyboard.press("Enter");
      await h.page.click('[data-act="missed-end"]');
      await sent(h, "shell.close");
      assert.deepEqual(await acts(h, "shell.close"), [{ id: "g_late" }]);
    },
    { reads: reads(true) },
  ));

t("a day that has passed, or none, is not sent", () =>
  withShell(
    async (h) => {
      await h.page.click('.x7-pask [data-act="missed-date"]');
      for (const day of ["2001-01-01", ""]) {
        await h.page.fill(".x7-mday", day);
        await h.page.click('[data-act="missed-save"]');
      }
      assert.equal(await h.page.$$eval(".x7-mday", (e) => e.length), 1, "the day still stands open");
      assert.deepEqual(await acts(h, "shell.extend"), []);
    },
    { reads: reads(true) },
  ));

t("the needs-you list has the same two answers, and Escape leaves the day but not the list", () =>
  withShell(
    async (h) => {
      await h.page.click('.x7-say [data-act="tray"]');
      assert.deepEqual(await texts(h, ".dcard .nacts button"), ["New date", "Close"]);
      await h.page.click('.dcard [data-act="missed-date"]');
      await h.page.waitForSelector(".dcard .x7-mday:focus");
      await h.page.keyboard.press("Escape");
      assert.deepEqual(await texts(h, ".dcard .nacts button"), ["New date", "Close"]);
      assert.equal(await focused(h), "New date");
    },
    { reads: reads(true) },
  ));

t("someone who may not decide sees that it missed, and is asked nothing", () =>
  withShell(
    async (h) => {
      assert.equal((await texts(h, ".x7-say"))[0], "Nothing needs you.");
      assert.equal(await h.page.$$eval(".x7-missed", (e) => e.length), 0);
      assert.match((await texts(h, ".x7-c2n"))[0] ?? "", /Missed/);
    },
    { reads: reads(false) },
  ));

/** How often the tile says it: its figure row and its line together. */
const saidMissed = async (h: Harness) => ((await texts(h, ".x7-tile")).join(" ").match(/Missed/g) ?? []).length;
const noNumber = { ...late, num: "", of: "", word: "Missed", trend: "" };

t("a missed goal says it once: the line says it, and the number stands alone with the money still on it", () =>
  withShell(
    async (h) => {
      assert.deepEqual(await texts(h, ".x7-pask b"), ["Missed its date"]);
      assert.equal(await saidMissed(h), 1);
      assert.match((await texts(h, ".x7-c2n"))[0] ?? "", /^4\s*of 10$/);
      assert.equal(await h.page.getAttribute(".x7-c2n>b", "title"), "$12 spent so far");
    },
    { reads: reads(true), spend: { g_late: 12_000_000 } },
  ));

t("a missed goal without a number says it once too, and leaves no empty row", () =>
  withShell(
    async (h) => {
      assert.deepEqual(await texts(h, ".x7-pask b"), ["Missed its date"]);
      assert.equal(await saidMissed(h), 1);
      assert.equal(await h.page.$$eval(".x7-c2n", (e) => e.length), 0);
    },
    { reads: { ...reads(true), "shell.projects": [noNumber] } },
  ));

t("without a number, someone who may not decide still sees that it missed", () =>
  withShell(
    async (h) => {
      assert.equal(await h.page.$$eval(".x7-pask", (e) => e.length), 0);
      assert.equal(await saidMissed(h), 1);
    },
    { reads: { ...reads(false), "shell.projects": [noNumber] } },
  ));
