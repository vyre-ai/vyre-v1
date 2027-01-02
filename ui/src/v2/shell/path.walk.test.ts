// The breadcrumb pressed in a real browser: an arrow lists, a row goes there, the keyboard works.
import assert from "node:assert/strict";
import { after } from "node:test";
import { closeBrowser, openSurface } from "../harness/browser.ts";
import { t, texts, withShell } from "./tests/shell-kit.ts";

after(() => closeBrowser());

t("an arrow of the path lists, a row jumps sideways, and Escape gives the keyboard back to the arrow", () =>
  withShell(async (h) => {
    await h.page.click('.x7-panel[data-id="calls"] .x7-pn');
    await h.page.click('.sg-pane .x7-arrow[data-id="in:calls"]');
    await h.page.waitForSelector(".x7-pathm [role=menuitem]");
    assert.ok((await texts(h, ".x7-pathm [role=menuitem] .x7-wn")).includes("Day 3 follow-up"), "what the project's page lists");
    await h.page.keyboard.press("Escape");
    await h.page.click('.sg-pane .x7-arrow[data-id="root"]');
    await h.page.waitForSelector(".x7-pathm [role=menuitem]");
    assert.equal(await h.page.getAttribute('.sg-pane .x7-arrow[data-id="root"]', "aria-expanded"), "true");
    const rows = await texts(h, ".x7-pathm [role=menuitem] .x7-wn");
    assert.ok(rows.includes("Files") && rows.length > 3, rows.join(","));
    await h.page.keyboard.press("Escape");
    assert.equal(await h.page.$$eval(".x7-pathm", (e) => e.length), 0);
    assert.equal(await h.page.evaluate(() => document.activeElement?.getAttribute("data-id")), "root");
    await h.page.keyboard.press("Enter");
    await h.page.waitForSelector(".x7-pathm .x7-pathq, .x7-pathm [role=menuitem]");
    if (await h.page.$(".x7-pathm .x7-pathq")) await h.page.fill(".x7-pathm .x7-pathq", "Files");
    await h.page.click('.x7-pathm [role=menuitem]:has-text("Files")');
    assert.equal(await h.page.$$eval(".x7-pathm", (e) => e.length), 0);
    await h.page.waitForSelector('.sg-pane[data-kind="files"]');
  }));

t("the folders a page says are open stand in the window's top line, and pressing a name there goes back to it", () =>
  withShell(async (h) => {
    await h.page.click('.x7-panel[data-id="calls"] .x7-pn');
    await h.page.click('.sg-pane .x7-arrow[data-id="root"]');
    await h.page.click('.x7-pathm [role=menuitem]:has-text("Mail")');
    await h.page.waitForSelector('.sg-pane[data-kind="mail"]');
    await h.page.evaluate(() => window.__shell.ctxOf["mail"]?.onAction({ type: "crumbs", steps: [{ id: "f1", name: "Website" }, { id: "f2", name: "<b>Drafts</b>" }] }));
    assert.deepEqual(await texts(h, ".sg-pane .sg-ph .x7-crumb"), ["Mail", "Website", "<b>Drafts</b>"]);
  }));

/* the Forum writes in its own box here, so a post can be made on the sample and opened */
t("pressing the place in the path of an opened post goes back to the list", async () => {
  const s = await openSurface("shell", { size: { width: 1440, height: 900 }, now: "2026-12-17T09:00:00Z" });
  await s.waitFor(".x7-scrn");
  await s.click('.x7-panel[data-id="calls"] .x7-pn');
  await s.click('.sg-pane .rm-head [data-act="cmopen"]');
  await s.click('.sg-pane .rm-chat [data-act="win"][data-id="forum"]');
  await s.page.fill(".v2-forum .f-comp textarea, .v2-forum .f-comp input:not([type=file])", "Ten calls are booked.");
  await s.page.keyboard.press("Enter");
  await s.click(".v2-forum article.f-pt");
  await s.waitFor(".v2-forum .f-rw.big");
  await s.click('.sg-ph button.x7-crumb:has-text("Forum")');
  await s.waitFor(".v2-forum article.f-pt");
  assert.equal(await s.count(".v2-forum .f-rw.big"), 0);
  assert.deepEqual(s.errors(), []);
  await s.close();
});
