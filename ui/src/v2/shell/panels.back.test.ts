// Back and forward, and places, in a real browser on the sample provider.
import assert from "node:assert/strict";
import type { Harness } from "./tests/harness.ts";
import { keys, openCalls, t, texts, through, withShell } from "./tests/panels.ts";

/* ---------- back and forward ---------- */
t("back and forward are dim with nowhere to go, and say where they would go", () =>
  withShell(async (h) => {
    assert.equal(await h.page.$eval(".x7-back", (e) => e.classList.contains("off")), true);
    assert.equal(await h.page.getAttribute(".x7-back", "aria-label"), "Back");
    await openCalls(h);
    assert.equal(await h.page.$eval(".x7-back", (e) => e.classList.contains("off")), false);
    assert.equal(await h.page.getAttribute(".x7-back", "aria-label"), "Back to All projects");
    assert.equal(await h.page.$eval(".x7-fwd", (e) => e.classList.contains("off")), true);
  }));

t("back shows the wall over the windows, which stay as they were; forward comes back to the window", () =>
  withShell(async (h) => {
    await openCalls(h);
    await h.page.click(".x7-wk");
    await h.page.click(".x7-back"); // the thing before is the conversation, still open: it gets the focus
    assert.equal(await h.page.$eval(".sg", (e) => e.classList.contains("x7-over")), false);
    assert.equal(await h.page.$eval(".sg-pane.focus", (e) => (e as HTMLElement).dataset.key), "room.calls");
    assert.deepEqual(await keys(h), ["room.calls", "work.calls"], "nothing else moved");
    await h.page.click(".x7-back"); // before that, the wall
    assert.equal(await h.page.$eval(".sg", (e) => e.classList.contains("x7-over")), true);
    assert.deepEqual(await h.page.$$eval(".x7-ghost7, .x7-under, .vn-stack", (e) => e.length), 0, "no window frame is drawn on Home");
    assert.equal(await h.page.getAttribute(".x7-fwd", "aria-label"), "Forward to Book 10 demo calls");
    await h.page.click(".x7-fwd");
    await h.page.click(".x7-fwd");
    assert.equal(await h.page.$eval(".sg", (e) => e.classList.contains("x7-over")), false);
    assert.equal(await h.page.$eval(".sg-pane.focus", (e) => (e as HTMLElement).dataset.key), "work.calls");
    assert.deepEqual(await keys(h), ["room.calls", "work.calls"]);
  }));

t("moving between two windows that are both on screen adds no entry; opening a new one does", () =>
  withShell(async (h) => {
    await openCalls(h);
    await h.page.click(".x7-wk");
    /* the focus moves to the conversation: both windows were on screen, so that is no new entry */
    await h.page.evaluate(() => (document.querySelector(".sg-pane[data-kind=room7] .sg-ph") as HTMLElement).click());
    assert.equal(await h.page.$eval(".sg-pane.focus", (e) => (e as HTMLElement).dataset["key"]), "room.calls");
    await h.page.click(".x7-back");
    assert.equal(await h.page.$eval(".sg", (e) => e.classList.contains("x7-over")), true, "back goes past the entry that changes nothing, to the wall");
    assert.equal(await h.page.getAttribute(".x7-back", "aria-label"), "Back", "and there is nothing before the wall");
  }));

t("back to a window that was closed brings it back in place of the one being left, and sets that one aside", () =>
  withShell(async (h) => {
    await openCalls(h); // 1: calls
    await h.page.click('.sg-pane .sg-ph [data-act="close"]'); // closing the last window leaves the wall: 2: wall
    await h.page.click('.x7-panel[data-id="ads"]'); // 3: ads
    assert.deepEqual(await keys(h), ["room.ads"]);
    await h.page.click(".x7-back"); // the wall
    await h.page.click(".x7-back"); // calls, closed: it comes back
    assert.deepEqual(await keys(h), ["room.calls"], "in place of ads");
    assert.deepEqual(await h.page.$$eval(".x7-ov", (e) => e.map((x) => x.getAttribute("aria-label"))), ["1 minimized"], "ads is set aside, not closed");
  }));

t("Cmd [ and Cmd ] do the same as the arrows, and a right click lists the last places", () =>
  withShell(async (h) => {
    await openCalls(h);
    await h.page.keyboard.press("Control+[");
    assert.equal(await h.page.$eval(".sg", (e) => e.classList.contains("x7-over")), true);
    await h.page.keyboard.press("Control+]");
    assert.equal(await h.page.$eval(".sg", (e) => e.classList.contains("x7-over")), false);
    await h.page.click(".x7-back", { button: "right" });
    assert.deepEqual(await texts(h, ".x7-hist button"), ["Book 10 demo calls", "All projects"]);
    await h.page.click('.x7-hist button:has-text("All projects")');
    assert.equal(await h.page.$eval(".sg", (e) => e.classList.contains("x7-over")), true);
  }));

t("a press of back also puts away an open panel", () =>
  withShell(async (h) => {
    await openCalls(h);
    await h.page.click(".sg-need");
    await h.page.click(".x7-back");
    assert.equal(await h.page.$$eval(".sg-tray", (e) => e.length), 0);
    assert.equal(await h.page.$eval(".sg", (e) => e.classList.contains("x7-over")), true);
  }));

/* ---------- places: the browser's Back and Forward and a pasted link ---------- */
const places = (h: Harness) => h.page.evaluate(() => window.__shell.actions.filter((a) => a["type"] === "history").map((a) => a["place"]));
const goPlace = (h: Harness, place: string) => h.page.evaluate((p) => window.__shell.surface.update({ place: p } as never), place);

t("the shell tells the host where the person is: Home at the start, then each window that comes to the front", () =>
  withShell(async (h) => {
    assert.deepEqual(await places(h), [""]);
    await openCalls(h);
    await h.page.click(".x7-wk");
    await through(h, { kind: "mail" });
    assert.deepEqual(await places(h), ["", "p/calls", "w/work/calls", "w/mail"]);
    await h.page.click(".x7-home");
    assert.deepEqual((await places(h)).slice(-1), [""], "the wall over the windows is Home");
  }));

t("the host asks for a place and the shell goes there without telling it back", () =>
  withShell(async (h) => {
    await goPlace(h, "p/ads");
    assert.deepEqual(await keys(h), ["room.ads"]);
    assert.deepEqual(await places(h), [""], "the host already knows; no second event");
    await goPlace(h, "");
    assert.equal(await h.page.$eval(".sg", (e) => e.classList.contains("x7-over")), true);
    await goPlace(h, "w/mail");
    assert.ok((await keys(h)).includes("mail"));
  }));

t("a pasted link opens its window first, and the host is never told Home on the way", () =>
  withShell(
    async (h) => {
      assert.deepEqual(await keys(h), ["room.calls"]);
      assert.equal(await h.page.evaluate(() => window.__shell.ctxOf["room"]?.view), "t7", "the thread reaches the conversation");
      assert.deepEqual(await places(h), [], "the host gave the place, so it is not told it back, and never told Home");
    },
    { place: "p/calls/t/t7" },
  ));

t("another thread of the same project is the same window; a place that names nothing is Home", () =>
  withShell(async (h) => {
    await goPlace(h, "p/calls/t/t1");
    await goPlace(h, "p/calls/t/t2");
    assert.deepEqual(await keys(h), ["room.calls"]);
    assert.ok((await h.page.evaluate(() => window.__shell.log)).includes("update room view=t2"));
    await goPlace(h, "nonsense");
    assert.equal(await h.page.$eval(".sg", (e) => e.classList.contains("x7-over")), true);
  }));
