// Guards that Home, the account menu, search, the New agent card and the Compute Manager filters say their words whole, by name and in the house style.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { closeBrowser as closeSurfaces, openSurface } from "../harness/browser.ts";
import { closeBrowser, haveBrowser, open } from "./tests/harness.ts";

const skip = !(await haveBrowser()) && "no Chromium";
after(async () => { await closeBrowser(); await closeSurfaces(); });

const LINE = "You started the goal. Due Fri 22 Jan, 12:30 in the afternoon";
const OFFER = { available: true, work: true, on: false, ideas: [] };

test("a goal card shows its whole sentence, down to the time at its end", { skip }, async () => {
  const s = await open({ width: 1200, patch: { web: { line: LINE } } });
  const line = s.page.locator(".x7-pline", { hasText: "You started the goal" });
  const cut = await line.evaluate((e) => ({ across: e.scrollWidth > e.clientWidth, down: e.scrollHeight > e.clientHeight }));
  assert.deepEqual(cut, { across: false, down: false });
  assert.deepEqual(s.errors, []);
  await s.close();
});

test("the daily offer starts where the headline and the Getting started line start", { skip }, async () => {
  for (const width of [1200, 390]) {
    const s = await open({ width, reads: { "shell.look": OFFER } });
    await s.page.waitForSelector(".ideas .id-h");
    const left = (sel: string): Promise<number> => s.page.locator(sel).first().evaluate((e) => {
      const r = document.createRange();
      r.selectNodeContents(e);
      return Math.round(r.getBoundingClientRect().left);
    });
    assert.equal(await left(".ideas .id-h span"), await left(".x7-wall .x7-say"), `at ${width}`);
    await s.close();
  }
});

test("every row of the account menu says its name", { skip }, async () => {
  const s = await open({});
  await s.page.click(".sg-me");
  const names = await s.page.locator(".x7-acct [role^=menuitem]").allInnerTexts();
  for (const want of ["Apps", "Customize", "Settings", "Add your iPhone", "Away", "Feedback", "Sign out"]) assert.ok(names.some((n) => n.trim() === want), `${want} in ${names.join(" | ")}`);
  assert.ok(names.some((n) => /^(Light|Dark)$/.test(n.trim())), names.join(" | "));
  await s.close();
});

test("search offers no place that no menu has", { skip }, async () => {
  const s = await open({});
  await s.page.click(".sg-search");
  await s.page.fill(".x7-palq", "libr");
  await s.page.waitForTimeout(300); // standard-ok: the search answers after a short pause in the typing and an empty answer draws no sign to wait for
  assert.doesNotMatch(await s.page.locator(".pal-l").innerText(), /\bLibrary\b/);
  await s.page.fill(".x7-palq", "files");
  await s.page.waitForSelector(".pal-l [role=option]");
  assert.match(await s.page.locator(".pal-l").innerText(), /Files/);
  await s.close();
});

test("the New agent card on the Team list says its whole sentence at any width", { skip }, async () => {
  for (const width of [1512, 700, 390]) {
    const t = await openSurface("team", { view: "", size: { width, height: 900 } });
    await t.waitFor(".ag.nu .ro");
    assert.equal(await t.page.evaluate(() => { const e = document.querySelector(".ag.nu .ro")!; return e.scrollHeight > e.clientHeight; }), false, `at ${width}`);
    await t.close();
  }
});

test("what is chosen in the Compute Manager is underlined, never a filled pill", { skip }, async () => {
  const c = await openSurface("computers", {});
  await c.waitFor(".cm-job");
  const looks = await c.page.evaluate(() => Array.from(document.querySelectorAll(".v2-computers .cm-row button[aria-pressed=true]")).map((e) => { const s = getComputedStyle(e); return [s.backgroundColor, s.borderTopLeftRadius, s.borderBottomStyle, s.borderBottomWidth].join(" "); }));
  assert.deepEqual(looks, ["rgba(0, 0, 0, 0) 0px solid 2px", "rgba(0, 0, 0, 0) 0px solid 2px"]);
  await c.close();
});

test("the last chats stand in the same column as the goal cards", { skip }, async () => {
  for (const width of [1512, 1100, 800, 390]) {
    const s = await open({ width });
    await s.page.waitForSelector(".x7-go button[data-act=recent-open]");
    await s.page.waitForSelector(".x7-wgrid .x7-c2");
    const edges = await s.page.evaluate(() => {
      const box = (sel: string): DOMRect => document.querySelector(sel)!.getBoundingClientRect();
      const grid = box(".x7-wall .x7-wgrid"), face = box(".x7-go button[data-act=recent-open]>:first-child"), when = box(".x7-go button[data-act=recent-open] em");
      // On a phone the words stand inside the cards, on the headline line.
      const start = innerWidth <= 620 ? (() => { const r = document.createRange(); r.selectNodeContents(document.querySelector(".x7-wall .x7-say")!); return r.getBoundingClientRect().left; })() : grid.left;
      const end = innerWidth <= 620 ? when.right : grid.right;
      return { left: Math.round(face.left - start), right: Math.round(end - when.right) };
    });
    assert.ok(Math.abs(edges.left) <= 4 && Math.abs(edges.right) <= 4, `at ${width}: ${JSON.stringify(edges)}`);
    // with no face on any row the names take the faces place, not a step further in
    const name = await s.page.evaluate(() => {
      document.querySelectorAll(".x7-go button[data-act=recent-open]>:first-child").forEach((f) => f.replaceWith(document.createElement("i")));
      const b = document.querySelector(".x7-go button[data-act=recent-open] b")!.getBoundingClientRect().left;
      const r = document.createRange(); r.selectNodeContents(document.querySelector(".x7-wall .x7-say")!);
      return Math.round(b - (innerWidth <= 620 ? r.getBoundingClientRect().left : document.querySelector(".x7-wall .x7-wgrid")!.getBoundingClientRect().left));
    });
    assert.ok(Math.abs(name) <= 4, `names at ${width}: ${name}`);
    await s.close();
  }
});
