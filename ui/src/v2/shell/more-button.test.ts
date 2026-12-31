// The "More" button in a window's head, in a real browser: it opens a short list, and a press opens the old page for that job.
// Skips with a message when the box has no Chromium.
// @reads /ui/src/v2/shell/tests/harness-entry.ts
import assert from "node:assert/strict";
import { t, texts, withShell } from "./tests/shell-kit.ts";

const mail = { "test.older": [] };

// the harness has no file page, so the window is given the page's own Edit button
t("Edit the file under More presses the file page's own Edit in that window; without one it opens the old page", () =>
  withShell(async (h) => {
    await h.page.click('.x7-panel[data-id="calls"] .x7-pn');
    await h.page.evaluate(() => window.__shell.ctxOf["room"]?.onOpen({ kind: "file", id: "checkprices" }));
    const older = async () => (await h.page.evaluate(() => window.__shell.log)).filter((l) => l.startsWith("older "));
    const press = async () => {
      await h.page.click(".sg-pane[data-kind=file] .x7-mb");
      await h.page.click(".x7-more [role=menuitem]");
    };
    await press();
    assert.deepEqual(await older(), ["older file:checkprices"]);
    await h.page.evaluate(() => {
      const b = document.createElement("button");
      b.dataset["a"] = "editask";
      b.textContent = "Edit";
      b.onclick = () => (b.textContent = "pressed");
      document.querySelector(".sg-pane[data-kind=file]")?.append(b);
    });
    await press();
    assert.deepEqual(await texts(h, ".sg-pane[data-kind=file] [data-a=editask]"), ["pressed"]);
    assert.equal((await older()).length, 1);
  }, { reads: mail }));

t("a window with old jobs has More next to Minimise; a press on a line opens that job's page", () =>
  withShell(async (h) => {
    await h.page.click('.x7-panel[data-id="calls"] .x7-pn');
    await h.page.evaluate(() => window.__shell.ctxOf["room"]?.onOpen({ kind: "mail" }));
    const labels = await h.page.$$eval(".sg-pane[data-kind=mail] .sg-ph button", (b) => b.map((x) => x.getAttribute("aria-label")));
    assert.deepEqual(labels.filter((l) => l === "More" || l === "Minimise"), ["More", "Minimise"]);
    await h.page.click(".sg-pane[data-kind=mail] .x7-mb");
    assert.deepEqual(await texts(h, ".x7-more [role=menuitem]"), ["Write a new mail", "Call a number", "Open the calendar"]);
    await h.page.click(".sg-pane[data-kind=mail] .x7-mb");
    assert.equal(await h.page.$$eval(".x7-more", (e) => e.length), 0, "a second press puts it away");
    await h.page.click(".sg-pane[data-kind=mail] .x7-mb");
    await h.page.click(".x7-more [role=menuitem]:has-text('Call a number')");
    assert.ok((await h.page.evaluate(() => window.__shell.log)).includes("older dial"));
    assert.equal(await h.page.$$eval(".x7-more", (e) => e.length), 0);
    // the shell draws a stand-in for Mail, so this stands where the mail window would and hears the press
    await h.page.evaluate(() => {
      const w = document.createElement("div");
      w.className = "v2-mail";
      w.addEventListener("mail-new", () => (w.textContent = "new mail asked for"));
      document.querySelector(".sg-pane[data-kind=mail] .sg-pb")?.append(w);
    });
    await h.page.click(".sg-pane[data-kind=mail] .x7-mb");
    await h.page.click(".x7-more [role=menuitem]:has-text('Write a new mail')");
    assert.deepEqual(await texts(h, ".sg-pane[data-kind=mail] .v2-mail"), ["new mail asked for"]);
    assert.ok(!(await h.page.evaluate(() => window.__shell.log)).some((l) => String(l).startsWith("older mail")), "no old page was asked for");
    await h.page.click(".sg-pane[data-kind=mail] .x7-mb");
    await h.page.keyboard.press("ArrowDown");
    await h.page.keyboard.press("ArrowDown");
    await h.page.keyboard.press("Enter");
    await h.page.waitForSelector(".sg-pane[data-kind=calendar]");
  }, { reads: mail }));

t("Data's Start a project opens the name box on Home, not the old page", () =>
  withShell(async (h) => {
    await h.page.click('.x7-panel[data-id="calls"] .x7-pn');
    await h.page.evaluate(() => window.__shell.ctxOf["room"]?.onOpen({ kind: "data" }));
    await h.page.click(".sg-pane[data-kind=data] .x7-mb");
    await h.page.click(".x7-more [role=menuitem]:has-text('Start a project')");
    await h.page.waitForSelector(".x7-newname");
    assert.equal(await h.page.evaluate(() => document.activeElement?.className), "x7-newname");
    assert.ok(!(await h.page.evaluate(() => window.__shell.log)).some((l) => String(l).startsWith("older")), "no old page was asked for");
  }, { reads: mail }));
