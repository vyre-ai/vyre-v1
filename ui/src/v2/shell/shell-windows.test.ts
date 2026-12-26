// Behaviour of the shell's windows and first-run checklist, in a real browser, on the sample provider.
// Skips with a message when the box has no Chromium.
// @reads /ui/src/v2/shell/tests/harness-entry.ts
// @reads /ui/src/v2/shell/tests/shoot.ts
import assert from "node:assert/strict";
import type { Harness } from "./tests/harness.ts";
import { DRAFTS, t, texts, withShell } from "./tests/shell-kit.ts";

/* ---------- windows ---------- */
const openCalls = (h: Harness) => h.page.click('.x7-panel[data-id="calls"] .x7-pn');
const log = (h: Harness) => h.page.evaluate(() => window.__shell.log);
const surfaceOpen = (h: Harness, target: { kind: string; id?: string }) =>
  h.page.evaluate((t) => window.__shell.ctxOf["room"]?.onOpen(t), target);

t("a conversation window: the pill, then icons only (browser and terminal, fill, minimise, close), each with a label", () =>
  withShell(async (h) => {
    await openCalls(h);
    assert.deepEqual(await texts(h, ".sg-pane .x7-capx > *"), ["Book 10 demo calls", "3 of 10", "On pace", ""]);
    const labels = await h.page.$$eval(".sg-pane .sg-ph button", (b) => b.map((x) => x.getAttribute("aria-label")));
    assert.deepEqual(labels, ["Forum", "Browser and terminal", "Minimise", "Close"], "one window: nothing to fill");
    assert.equal(await h.page.$$eval(".sg-pane .sg-ph button:not([title])", (e) => e.length), 0);
    assert.deepEqual(await log(h), ["mount room"]);
  }));

t("two-up: the chat on the left, the resource on the right, one handle between, and a surface is mounted by name", () =>
  withShell(async (h) => {
    await openCalls(h);
    await h.page.click(".x7-wk");
    assert.deepEqual(await h.page.$$eval(".sg-pane", (e) => e.map((x) => (x as HTMLElement).dataset.key)), ["room.calls", "work.calls"]);
    assert.equal(await h.page.$$eval(".sg-panes > .x7-div", (e) => e.length), 1);
    assert.equal(await h.page.$eval(".sg-pane:nth-of-type(1)", (e) => e.classList.contains("x7-chatside")), true);
    assert.deepEqual(await texts(h, ".sg-pane[data-kind=work] .sg-pt b"), ["Browser and terminal"]);
    assert.deepEqual(await texts(h, ".sg-pane[data-kind=work] [data-stub]"), ["work calls"]);
    const gap = await h.page.evaluate(() => {
      const [a, b] = [...document.querySelectorAll(".sg-pane")].map((x) => x.getBoundingClientRect());
      return Math.round((b as DOMRect).left - (a as DOMRect).right);
    });
    assert.ok(gap >= 8 && gap <= 14, "one standard gap, got " + gap);
    const ids = await h.page.evaluate(() => [window.__shell.ctxOf["work"]?.id, window.__shell.ctxOf["work"]?.view]);
    assert.deepEqual(ids, ["calls", "home"]);
  }));

t("a redraw of the windows leaves the keyboard where it is, inside a window that stays", () =>
  withShell(async (h) => {
    await openCalls(h);
    await h.page.evaluate(() => {
      const b = document.createElement("button");
      b.id = "held";
      document.querySelector(".sg-pane [data-stub]")?.appendChild(b);
      b.focus();
    });
    await surfaceOpen(h, { kind: "mail" });
    assert.equal(await h.page.$$eval(".sg-pane", (e) => e.length), 2);
    assert.equal(await h.page.evaluate(() => document.activeElement?.id), "held");
  }));

t("a surface that is not registered yet shows its name quietly, and still gets a window", () =>
  withShell(async (h) => {
    await openCalls(h);
    await surfaceOpen(h, { kind: "library" });
    assert.deepEqual(await texts(h, ".sg-pane[data-kind=library] .x7-quiet"), ["library"]);
    assert.deepEqual(await texts(h, ".sg-pane[data-kind=library] .sg-pt b"), ["Library"]);
  }));

t("never more than two windows; the older tool is set aside and counted in the top line, not closed", () =>
  withShell(async (h) => {
    await openCalls(h);
    await h.page.click(".x7-wk");
    await surfaceOpen(h, { kind: "mail" });
    assert.equal(await h.page.$$eval(".sg-pane", (e) => e.length), 2);
    assert.deepEqual(await texts(h, ".x7-ov"), ["1"]);
    assert.equal(await h.page.getAttribute(".x7-ov", "title"), "1 minimized");
    assert.equal((await log(h)).filter((l) => l.startsWith("unmount")).length, 0, "set aside is not closed");
    await h.page.click(".x7-ov");
    await h.page.click('.x7-winm [data-act="ov-un"]');
    assert.deepEqual(await h.page.$$eval(".sg-pane", (e) => e.map((x) => (x as HTMLElement).dataset.key)), ["room.calls", "work.calls"]);
    assert.equal(await h.page.$$eval(".x7-ov", (e) => e.length), 1, "mail is now the one set aside");
  }));

t("close unmounts the surface; minimise keeps it; closing the last window shows the wall", () =>
  withShell(async (h) => {
    await openCalls(h);
    await h.page.click('.sg-pane .sg-ph [data-act="shelve"]');
    assert.equal(await h.page.$$eval(".sg-pane", (e) => e.length), 0);
    assert.equal(await h.page.$eval(".sg-floor", (e) => (e as HTMLElement).hidden), false, "no window: the wall");
    assert.deepEqual(await texts(h, ".x7-ov"), ["1"]);
    await h.page.click(".x7-ov");
    await h.page.click('.x7-winm [data-act="ov-un"]');
    await h.page.click('.sg-pane .sg-ph [data-act="close"]');
    assert.deepEqual(await log(h), ["mount room", "unmount room"]);
    assert.equal(await h.page.$$eval(".x7-ov", (e) => e.length), 0, "a count of zero is not shown");
  }));

t("fill the window: the other goes aside; the same icon brings it back; F does the same", () =>
  withShell(async (h) => {
    await openCalls(h);
    await h.page.click(".x7-wk");
    await h.page.click('.sg-pane[data-kind=work] [data-act="fill"]');
    assert.equal(await h.page.$$eval(".sg-pane", (e) => e.length), 1);
    assert.equal(await h.page.getAttribute('.sg-pane [data-act="fill"]', "aria-label"), "Bring the others back");
    await h.page.keyboard.press("f");
    assert.equal(await h.page.$$eval(".sg-pane", (e) => e.length), 2);
  }));

t("the handle between two windows resizes them, and the widths stay", () =>
  withShell(async (h) => {
    await openCalls(h);
    await h.page.click(".x7-wk");
    const before = await h.page.$eval(".sg-pane", (e) => e.getBoundingClientRect().width);
    const d = (await (await h.page.$(".x7-div"))?.boundingBox()) as { x: number; y: number; width: number; height: number };
    await h.page.mouse.move(d.x + d.width / 2, d.y + 200);
    await h.page.mouse.down();
    await h.page.mouse.move(d.x + 200, d.y + 200, { steps: 4 });
    await h.page.mouse.up();
    const after = await h.page.$eval(".sg-pane", (e) => e.getBoundingClientRect().width);
    assert.ok(Math.abs(after - before) > 60, `the chat changed width: ${before} to ${after}`);
    await surfaceOpen(h, { kind: "mail" });
    await h.page.click('.sg-pane[data-kind=mail] [data-act="close"]');
    await h.page.click(".x7-wk");
    const again = await h.page.$eval(".sg-pane", (e) => e.getBoundingClientRect().width);
    assert.ok(Math.abs(again - after) < 4, "remembered per window");
  }));

t("the notch: the first window is cut round the mark, which is a real V of dots; it leans, and sleeps when nothing moves", () =>
  withShell(async (h) => {
    await openCalls(h);
    assert.equal(await h.page.$$eval(".x7-home .vn-mark circle", (e) => e.length > 40), true);
    const clip = await h.page.$eval(".sg-pane", (e) => (e as HTMLElement).style.clipPath);
    assert.ok(clip.startsWith("path("), "one outline clips the window");
    assert.equal(await h.page.$$eval(".sg-pane > .vn-line .e", (e) => e.length), 1, "the hairline is part of the outline");
    assert.ok((await h.page.$eval(".sg-pane", (e) => getComputedStyle(e).getPropertyValue("--notch-x"))) !== "");
    assert.equal(await h.page.getAttribute(".x7-home", "aria-label"), "All projects");
  }));

t("the wall comes over the windows from the mark, and Esc puts it away; the windows stay as they were", () =>
  withShell(async (h) => {
    await openCalls(h);
    await h.page.click(".x7-wk");
    await h.page.click(".x7-home");
    assert.equal(await h.page.$eval(".sg", (e) => e.classList.contains("x7-over")), true);
    assert.equal(await h.page.getAttribute(".x7-home", "aria-label"), "Back to your windows");
    assert.equal(await h.page.$$eval(".x7-ghost7, .x7-under, .vn-stack", (e) => e.length), 0, "no window frame is drawn on Home");
    await h.page.keyboard.press("Escape");
    assert.equal(await h.page.$eval(".sg", (e) => e.classList.contains("x7-over")), false);
    assert.equal(await h.page.$$eval(".sg-pane", (e) => e.length), 2);
  }));

t("Cmd 1 opens the first project in wall order", () =>
  withShell(async (h) => {
    await h.page.keyboard.press("Control+1");
    assert.deepEqual(await texts(h, ".sg-pane .x7-capnm b"), ["Book 10 demo calls"]);
  }));

t("the one composer: with a conversation open it is inside that window, so the floating one goes; a tool alone gets 'Ask or change <window>' and takes the sentence first", () =>
  withShell(async (h) => {
    await openCalls(h);
    assert.equal(await h.page.$eval(".sg-dockbar", (e) => (e as HTMLElement).hidden), true);
    await h.page.click('.sg-pane .sg-ph [data-act="close"]');
    await h.page.click('.x7-ov, .x7-panel[data-id="ads"]');
    await h.page.click('.sg-pane .sg-ph [data-act="close"]');
    await h.page.evaluate(() => window.__shell.surface.update({}));
    await h.page.click(".x7-panel[data-id=calls] .x7-pn");
    await surfaceOpen(h, { kind: "mail" });
    await h.page.click('.sg-pane[data-kind=room7] [data-act="close"]');
    assert.equal(await h.page.$eval(".sg-dockbar", (e) => (e as HTMLElement).hidden), false);
    assert.equal(await h.page.$eval(".x7-field", (e) => (e as HTMLInputElement).placeholder), "Ask or change Mail");
    await h.page.fill(".x7-field", "find the March invoice");
    await h.page.press(".x7-field", "Enter");
    const l = await log(h);
    assert.ok(l.includes("say mail: find the March invoice"));
    assert.equal((await h.page.evaluate(() => window.__shell.acts)).filter((a) => a.a === "shell.say").length, 0, "the window took it");
  }));

t("home for a new owner: a first-run checklist in sentences, a check where a step is done, no pill", () =>
  withShell(async (h) => {
    assert.equal((await texts(h, ".x7-firsth > span"))[0], "Getting started. 2 of 5 done.");
    assert.equal(await h.page.$$eval(".x7-first li", (e) => e.length), 0, "one line until asked");
    await h.page.click('.x7-first [data-act="ck-all"]');
    assert.deepEqual(await texts(h, ".x7-first li"), ["Enter your license code in Settings, under General. No agent works without one.", "Connect an AI account. Your agents need one to work.", "Meet your agent and say what you want done.", "Open your first project.", "Invite someone to your company."]);
    assert.equal(await h.page.$eval(".x7-first ul", (e) => getComputedStyle(e).listStyleType), "none", "no bullets");
    assert.equal(await h.page.$$eval(".x7-first li > button", (e) => e.filter((x) => getComputedStyle(x).display === "flex").length), 3, "each arrow sits beside its words");
    assert.equal(await h.page.$$eval(".x7-first li.done", (e) => e.length), 2);
    assert.equal(await h.page.$$eval(".x7-first li.done button", (e) => e.length), 0, "a done step is not pressable");
    assert.equal(await h.page.$$eval(".x7-first li > button", (e) => e.length), 3);
  }, { patch: DRAFTS }),
);

t("the first-run checklist: pressing a step opens the window where it is done", () =>
  withShell(async (h) => {
    await h.page.click('.x7-first [data-act="ck-all"]');
    await h.page.click('.x7-first li button[data-key="connect_ai_account"]');
    await h.page.waitForSelector(".sg-pane");
    assert.ok((await h.page.$$eval(".sg-pane", (e) => e.length)) >= 1, "the step opened a window");
  }, { patch: DRAFTS }),
);

t("the first-run checklist: the AI account step is first and opens AI accounts", () =>
  withShell(async (h) => {
    assert.equal(await h.page.$eval(".x7-first .x7-next", (e) => e.getAttribute("data-key")), "connect_ai_account", "the next step is on the line");
    await h.page.click(".x7-first .x7-next");
    await h.page.waitForSelector(".sg-pane");
    assert.ok((await texts(h, ".sg-pane")).join(" ").includes("AI accounts"), "AI accounts window");
  }, { patch: DRAFTS }),
);

t("the first-run checklist: Hide this removes it", () =>
  withShell(async (h) => {
    await h.page.click('.x7-first [data-act="ck-hide"]');
    assert.equal(await h.page.$$eval(".x7-first", (e) => e.length), 0);
  }, { patch: DRAFTS }),
);
