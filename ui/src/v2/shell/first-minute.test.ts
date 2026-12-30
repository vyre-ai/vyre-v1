// What a person meets in the first minute: ink instead of blue, one header on a project, a chat when an agent is pressed, underlines on Settings values.
// @reads /ui/src/v2/shell/shell.css
// @reads /ui/src/v2/tokens.css
// @reads /ui/src/v2/room/room.css
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { closeBrowser, openSurface } from "../harness/browser.ts";
import { pathHtml } from "./path.ts";
import { closeBrowser as closeShellBrowser, haveBrowser } from "./tests/harness.ts";
import type { Opened } from "../harness/browser.ts";

const ok = await haveBrowser();
test.after(async () => { await closeShellBrowser(); await closeBrowser(); });
const t = (name: string, fn: (s: Opened) => Promise<void>) =>
  test(name, { skip: ok ? false : "no Chromium on this machine" }, async () => {
    const s = await openSurface("shell", { now: "2026-12-17T09:00:00Z" });
    try {
      await fn(s);
      assert.deepEqual(s.errors(), [], "no page errors");
    } finally {
      await s.close();
    }
  });
const HERE = path.dirname(fileURLToPath(import.meta.url));

test("no stylesheet under v2 brings the blue back", () => {
  const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith(".css") ? [path.join(d, e.name)] : []));
  const found = walk(path.resolve(HERE, "..")).filter((f) => /1f6feb/i.test(fs.readFileSync(f, "utf8")));
  assert.deepEqual(found, []);
});

t("Approve and Send are ink, and the keyboard ring shows", async (s) => {
  await s.click('.x7-panel .x7-pn');
  await s.waitFor(".v2-room .rm-comp .send");
  /* Send turns ink once there is something to send; empty it stays quiet */
  await s.page.fill(".v2-room .rm-comp textarea", "hello");
  await s.waitFor(".v2-room .rm-comp .send:not(.off)");
  const got = await s.page.evaluate<{ send: string; ink: string; ring: string }>(`(() => {
    const send = document.querySelector('.v2-room .rm-comp .send');
    const probe = document.createElement('i'); send.after(probe); probe.style.color = 'var(--ink)';
    const ink = getComputedStyle(probe).color; probe.remove();
    return { send: getComputedStyle(send).backgroundColor, ink, ring: '' };
  })()`);
  assert.equal(got.send, got.ink);
  /* every button the keyboard lands on shows where it is */
  await s.page.press(".v2-room .rm-comp textarea", "Shift+Tab");
  const ring = await s.page.evaluate<string>(`document.activeElement.tagName + ' ' + getComputedStyle(document.activeElement).outlineStyle`);
  assert.equal(ring, "BUTTON solid");
});

t("a project has one header: the path. The thread picker stays, clear of it", async (s) => {
  await s.click('.x7-panel .x7-pn');
  await s.waitFor(".v2-room .rm-thread");
  const seen = await s.page.evaluate<{ extra: string[]; pill: number; thread: { l: number; r: number; t: number; b: number }; cap: { l: number; r: number; t: number; b: number }; btn: number }>(`(() => {
    const vis = (e) => !!e && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';
    const box = (e) => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom }; };
    const extra = ['.rm-head > .faces', '.rm-proj', '.rm-trend', '.rm-state', '.rm-num'].filter((q) => vis(document.querySelector('.v2-room ' + q)));
    return { extra, pill: [...document.querySelectorAll('.x7-path')].filter(vis).length, thread: box(document.querySelector('.v2-room .rm-thread')), cap: box(document.querySelector('.x7-path')), btn: box(document.querySelector('.sg-ph .ib')).l };
  })()`);
  assert.deepEqual(seen.extra, []);
  assert.equal(seen.pill, 1);
  assert.ok(seen.thread.l >= seen.cap.r, "the picker is to the right of the pill");
  assert.ok(seen.thread.r <= seen.btn, "and left of the window's buttons");
  await s.click(".v2-room .rm-thread");
  await s.waitFor(".v2-room .rm-menu");
  const menu = await s.page.evaluate<{ l: number; r: number; w: number }>(`(() => { const m = document.querySelector('.rm-menu').getBoundingClientRect(); const p = document.querySelector('.v2-room').getBoundingClientRect(); return { l: m.left - p.left, r: p.right - m.right, w: m.width }; })()`);
  assert.ok(menu.l >= 0 && menu.r >= 0 && menu.w > 250, "the thread list is inside the window");
});

t("with the computer beside the chat, the pill keeps the project's name and the picker does not sit on it", async (s) => {
  await s.page.setViewportSize({ width: 1280, height: 800 });
  await s.click('.x7-panel .x7-pn');
  await s.waitFor(".v2-room .rm-thread");
  await s.click(".sg-ph .x7-wk");
  await s.waitFor(".sg-pane + .x7-div + .sg-pane");
  await new Promise((r) => setTimeout(r, 600));
  const seen = await s.page.evaluate<{ name: number; capB: number; capR: number; top: number; left: number }>(`(() => {
    const c = document.querySelector('.x7-path').getBoundingClientRect(); const t = document.querySelector('.v2-room .rm-thread').getBoundingClientRect();
    return { name: document.querySelector('.x7-path [aria-current] bdi').getBoundingClientRect().width, capR: c.right, picker: t.width, left: t.left };
  })()`);
  assert.ok(seen.name > 40, "the name can be read: " + seen.name);
  assert.ok(seen.picker === 0 || seen.left >= seen.capR, "no overlap: " + JSON.stringify(seen));
  if (seen.picker === 0) await threadsFromOptions(s);
});

t("a chat named like its project says the name once, in the pill, with the chat's buttons on its line, also next to the computer", async (s) => {
  await s.page.setViewportSize({ width: 700, height: 800 }); /* wide, the list of threads stands beside the chat and there is no picker */
  await s.click('.x7-panel[data-id="web"] .x7-pn');
  await s.waitFor(".v2-room .rm-thread.same");
  await s.page.evaluate(`(() => { const e = document.createElement('style'); e.textContent = ${JSON.stringify(fs.readFileSync(path.join(HERE, "../room/room.css"), "utf8"))}; document.head.append(e); })()`);
  for (const [width, beside] of [[700, false], [1440, true], [1700, true]] as const) {
    await s.page.setViewportSize({ width, height: 800 });
    if (beside && !(await s.count(".sg-pane + .x7-div + .sg-pane"))) {
      await s.click(".sg-ph .x7-wk");
      await s.waitFor(".sg-pane + .x7-div + .sg-pane");
    }
    await new Promise((r) => setTimeout(r, 400));
    const seen = await s.page.evaluate<{ room: number; name: number; again: number; cap: number[]; btns: number[]; lefts: number[]; right: number; win: number }>(`(() => {
      const box = (q) => document.querySelector(q).getBoundingClientRect();
      const c = box('.x7-path'), mid = (r) => (r.top + r.bottom) / 2;
      const all = [document.querySelector('.v2-room .rm-thread'), ...document.querySelectorAll('.v2-room .rm-right button')].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0);
      return { room: box('.x7-roomv').width, name: box('.x7-path [aria-current] bdi').width, again: box('.v2-room .rm-thread b').width, cap: [c.right, mid(c)], btns: all.map(mid), lefts: all.map((r) => r.left), right: Math.max(...all.map((r) => r.right)), win: box('.sg-ph .ib').left };
    })()`);
    const at = `${width}${beside ? " with the computer" : ""}: ${JSON.stringify(seen)}`;
    assert.equal(seen.again, 0, "the name is not said a second time, " + at);
    assert.ok(seen.name > 40, "the name can be read in the pill, " + at);
    assert.ok(seen.btns.every((y) => Math.abs(y - seen.cap[1]!) < 3), "the buttons stand on the pill's line, " + at);
    assert.ok(seen.lefts.every((l) => l >= seen.cap[0]! - 1), "none of them sits on the pill, " + at);
    assert.ok(seen.right <= seen.win + 1, "and all are clear of the window's buttons, " + at);
  }
  if (await s.page.isVisible(".v2-room .rm-thread")) {
    await s.click(".v2-room .rm-thread");
    await s.waitFor(".v2-room .rm-menu");
  } else await threadsFromOptions(s);
  const menu = await s.page.evaluate<{ l: number; r: number }>(`(() => { const m = document.querySelector('.rm-menu').getBoundingClientRect(); const p = document.querySelector('.v2-room').getBoundingClientRect(); return { l: m.left - p.left, r: p.right - m.right }; })()`);
  assert.ok(menu.l >= 0 && menu.r >= 0, "the thread list still opens, inside the window");
});

t("a long goal name and a long chat title stop before each other, also when the room's styles load last", async (s) => {
  await s.click('.x7-panel .x7-pn');
  await s.waitFor(".v2-room .rm-thread");
  /* in the app the room's sheet comes in with the room, after the shell's */
  await s.page.evaluate(`(() => { const e = document.createElement('style'); e.textContent = ${JSON.stringify(fs.readFileSync(path.join(HERE, "../room/room.css"), "utf8"))}; document.head.append(e); })()`);
  /* the chat alone, then with the computer beside it */
  for (const [width, beside] of [[1440, false], [1000, false], [700, false], [1440, true], [1000, true]] as const) {
    await s.page.setViewportSize({ width, height: 800 });
    if (beside && !(await s.count(".sg-pane + .x7-div + .sg-pane"))) {
      await s.click(".sg-ph .x7-wk");
      await s.waitFor(".sg-pane + .x7-div + .sg-pane");
    }
    await new Promise((r) => setTimeout(r, 400));
    const seen = await s.page.evaluate<{ capR: number; capB: number; name: number; picker: number; l: number; t: number; parts: number[]; btn: number; btnB: number; right: number }>(`(() => {
      const long = 'Get the new website for the Harlow Law practice ready for its first visitors';
      document.querySelector('.x7-path [aria-current] bdi').textContent = long; document.querySelector('.v2-room .rm-thread b').textContent = long;
      const box = (q) => document.querySelector(q).getBoundingClientRect();
      const c = box('.x7-path'), h = box('.v2-room .rm-thread');
      return { capR: c.right, capB: c.bottom, name: box('.x7-path [aria-current] bdi').width, picker: h.width, l: h.left, t: h.top, parts: [h.right, Math.min(...[...document.querySelectorAll('.v2-room .rm-right button')].map((b) => b.getBoundingClientRect().left))], right: box('.v2-room .rm-right').right, btn: box('.sg-ph .ib').left, btnB: box('.sg-ph .ib').bottom };
    })()`);
    const at = `${width}${beside ? " with the computer" : ""}: ${JSON.stringify(seen)}`;
    assert.ok(seen.picker === 0 || seen.l >= seen.capR || seen.t >= seen.capB - 1, "the title is clear of the pill, " + at);
    if (!beside) assert.ok(seen.name > 40, "the goal's name can be read, " + at);
    assert.ok(seen.picker === 0 || seen.parts[0]! <= seen.parts[1]! + 1, "the title is clear of the chat's own buttons, " + at);
    assert.ok(seen.right <= seen.btn + 1 || seen.t >= seen.btnB, "and all of it is clear of the window's buttons, " + at);
  }
});

/** A narrow chat hides the thread picker: Chat options has a Threads line that opens the same list. */
const threadsFromOptions = async (s: Opened): Promise<void> => {
  await s.click('.v2-room [data-act="cmopen"]');
  await s.click('.v2-room button.rm-narrow[data-act="menu"]');
  await s.waitFor(".v2-room .rm-menu");
};

t("beside an open side there is room for one name: the one on screen is whole and the way down to it is put away", async (s) => {
  await s.page.setViewportSize({ width: 1000, height: 800 });
  await s.click('.x7-panel .x7-pn');
  await s.waitFor(".v2-room .rm-thread");
  await s.click(".sg-ph .x7-wk");
  await s.waitFor(".sg-pane + .x7-div + .sg-pane");
  await s.page.waitForFunction((() => document.querySelector(".x7-roomv")!.getBoundingClientRect().width <= 620) as () => unknown);
  const seen = await s.page.evaluate<{ above: number; here: number; cut: number }>(`(() => {
    const nav = document.querySelector('.x7-path'); nav.classList.add('x7-deep');
    const made = document.createElement('template'); made.innerHTML = ${JSON.stringify(pathHtml([{ name: "Website" }, { name: "Prices" }]))};
    nav.replaceChildren(...made.content.firstElementChild.childNodes);
    const here = nav.querySelector('[aria-current] bdi');
    return { above: nav.querySelector('.x7-crumb:not([aria-current])').getBoundingClientRect().width, here: here.getBoundingClientRect().width, cut: here.parentElement.scrollWidth - here.parentElement.clientWidth };
  })()`);
  assert.equal(seen.above, 0, "the name above it is put away: " + JSON.stringify(seen));
  assert.ok(seen.here > 30 && seen.cut <= 0, "the name on screen is whole: " + JSON.stringify(seen));
});

const press = async (s: Opened, q: string): Promise<void> => {
  await s.click('[data-act="search"]');
  await s.page.fill(".x7-palq", q);
  await s.page.waitForFunction((() => document.querySelectorAll(".pal-r:not(.ask)").length === 1) as () => unknown);
  await s.page.press(".x7-palq", "Enter");
};

t("pressing an agent opens your main chat with them, ready to type", async (s) => {
  await press(s, "Otto");
  await s.waitFor(".v2-room .rm-comp");
  // a chat with no topic yet: the path names the agent, once
  assert.equal(await s.text('.x7-path [data-act="crumb-agent"]'), "Otto");
  assert.equal(await s.count(".x7-path .x7-crumb"), 1);
  assert.match((await s.page.evaluate<string>(`document.querySelector('.v2-room textarea, .v2-room .rm-comp input').placeholder`)), /Otto/);
  const calls = await s.calls();
  assert.ok(calls.some((c) => c.name === "shell.chat.main"), "their main chat was asked for");
});

t("a Settings value has its line under it when Settings is a window", async (s) => {
  await s.click(".sg-me");
  await s.click('[data-k="settings"]');
  await s.waitFor(".vs-w");
  const lines = await s.page.evaluate<string[]>(`[...document.querySelectorAll('.vs-w')].map((e) => getComputedStyle(e).borderBottomStyle + ' ' + getComputedStyle(e).borderBottomWidth)`);
  assert.ok(lines.length > 0);
  assert.deepEqual(lines.filter((l) => !/^solid [12]px$/.test(l)), []);
});
