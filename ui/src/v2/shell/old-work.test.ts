// Work found in old chats, on Home: outlined cards, the page one opens, and what it takes to make it a project.
// @reads /ui/src/v2/shell/shell.css
import assert from "node:assert/strict";
import test from "node:test";
import { TEST_START } from "../clock.ts";
import { curveOf, dayOf } from "./old-work.ts";
import type { OldWork } from "./old-work.ts";
import type { Project } from "./types.ts";
import { closeBrowser, haveBrowser, open } from "./tests/harness.ts";
import type { Harness, Opts } from "./tests/harness.ts";

const DAY = 86_400_000;
const chat = (id: string, days: number, say: string) => ({ conversationId: id, at: TEST_START - days * DAY, provider: "codex", say });
const work: OldWork[] = [
  { name: "Tea shop site", done: "The site sells tea", next: "Pick the photos", last: TEST_START - 2 * DAY, quiet: false, chats: [chat("isc_a", 2, "Make the shop page"), chat("isc_b", 9, "Which <b>photos</b> fit?")] },
  { name: "Tax papers", last: TEST_START - 20 * DAY, quiet: true, chats: [chat("isc_c", 20, "Sort my receipts")] },
];
const empty = { "shell.projects": [], "shell.screens": null, "shell.asks": [] };

const ok = await haveBrowser();
test.after(closeBrowser);
const t = (name: string, o: Opts, fn: (h: Harness) => Promise<void>) =>
  test(name, { skip: ok ? false : "no Chromium on this machine" }, async () => {
    const h = await open({ counts: { needs: 0 }, ...o, reads: { ...empty, "shell.old_work": { work }, ...o.reads } });
    try {
      await fn(h);
      assert.deepEqual(h.errors, [], "no page errors");
    } finally {
      await h.close();
    }
  });
const acts = (h: Harness) => h.page.evaluate(() => window.__shell.acts);
const names = async (h: Harness) => (await acts(h)).map((a) => a.a).filter((a) => /project\.(start|goal)|old_work/.test(a));

test("the line climbs with the chats of the last four weeks and never leaves the card", () => {
  const now = TEST_START;
  const p = curveOf([{ at: now - 60 * DAY }, { at: now - 14 * DAY }, { at: now - DAY }], now);
  assert.equal(p.length, 12);
  assert.ok(p.every(([x, y], i) => x >= 0 && x <= 100 && y >= 0 && y <= 100 && (i === 0 || y <= p[i - 1]![1])));
  assert.ok(p[0]![1] > p[11]![1], "it ends higher than it began");
  assert.equal(curveOf([], now).length, 12, "a piece without chats is a flat line, not an error");
});

test("a day is said as people say it, in the person's own zone", () => {
  const zone = "Asia/Bangkok";
  const now = Date.UTC(2026, 11, 25, 2);
  assert.equal(dayOf(Date.UTC(2026, 11, 24, 18), now, zone), "today", "one in the morning there");
  assert.equal(dayOf(Date.UTC(2026, 11, 24, 16), now, zone), "yesterday");
  assert.equal(dayOf(Date.UTC(2026, 11, 21, 5), now, zone), "Mon");
  assert.equal(dayOf(Date.UTC(2026, 11, 4, 5), now, zone), "Fri 4 Dec");
  assert.equal(dayOf(Date.UTC(2025, 11, 4, 5), now, zone), "Thu 4 Dec 2025");
  assert.equal(dayOf(now + 9 * DAY, now, zone), "today", "a clock that runs ahead never says a day to come");
});

t("with old work and no project, Home offers to make projects of it instead of the three beginnings", {}, async ({ page }) => {
  assert.equal((await page.textContent(".x7-say"))?.trim(), "Your work is here. Make them projects?");
  assert.equal(await page.locator(".v2-begin").count(), 0);
  assert.deepEqual(await page.locator(".x7-was .x7-pn").allTextContents(), ["Tea shop site", "Tax papers", "New project"]);
  assert.match((await page.locator(".x7-was .x7-pline").nth(1).textContent()) ?? "", /^1 old chat, quiet since /);
  const left = (s: string) => page.locator(s).evaluateAll((l) => l.map((e) => Math.round(e.getBoundingClientRect().left)));
  const names = await left(".x7-was .x7-pn"), cards = await left(".x7-was");
  assert.deepEqual(names, cards.map((x) => x + 20), "a name never stands on the edge of its card");
  assert.deepEqual(names, await left(".x7-was .x7-pline"), "the name and the line below it start at the same place");
});

t("one piece is asked for as one", { reads: { "shell.old_work": { work: work.slice(1) } } }, async ({ page }) => {
  assert.equal((await page.textContent(".x7-say"))?.trim(), "Your work is here. Make it a project?");
});

t("without old work Home begins as before", { reads: { "shell.old_work": { work: [] } } }, async ({ page }) => {
  assert.equal(await page.locator(".v2-begin").count(), 1);
  assert.equal(await page.locator(".x7-was").count(), 0);
});

test("beside real projects the old work comes after them, and nothing is offered on top", { skip: ok ? false : "no Chromium on this machine" }, async () => {
  const h = await open({ reads: { "shell.old_work": { work } } });
  const cls = await h.page.locator('.x7-screen[data-s="0"] .x7-panel').evaluateAll((l) => l.map((e) => e.classList.contains("x7-was")));
  assert.equal(await h.page.locator('[data-act="old-all"]').count(), 0);
  await h.close();
  assert.deepEqual(cls.slice(-2), [true, true]);
  assert.ok(cls.length > 2 && cls.slice(0, -2).every((x) => !x));
});

t("a card opens its page; Back and Escape return to it", {}, async ({ page }) => {
  await page.click('[data-act="old-open"]');
  assert.equal((await page.textContent(".x7-old .x7-say"))?.trim(), "Tea shop site. Not a project yet.");
  assert.equal(await page.inputValue(".x7-olddone"), "The site sells tea");
  assert.deepEqual(await page.locator(".x7-old li p").allTextContents(), ["Make the shop page", "Which <b>photos</b> fit?"], "a chat's words are only text");
  assert.equal(await page.locator(".sg-comp").isVisible(), true, "the box stays");
  await page.keyboard.press("Escape");
  assert.equal(await page.evaluate(() => (document.activeElement as HTMLElement).dataset["id"]), "isc_a");
  await page.keyboard.press("Enter");
  await page.click('[data-act="old-back"]');
  assert.equal(await page.locator(".x7-old").count(), 0);
});

t("Make it a project makes it with the words the person wrote, then lets the card go, and opens it", {}, async (h) => {
  await h.page.click('[data-act="old-open"]');
  await h.page.fill(".x7-olddone", "Ten people bought tea");
  await h.page.click('[data-act="old-make"]');
  await h.page.waitForSelector('[data-stub="room"]');
  assert.deepEqual(await names(h), ["shell.project.start", "shell.project.goal", "shell.old_work.settle"]);
  const [made, goal, settled] = (await acts(h)).filter((a) => /project\.(start|goal)|settle/.test(a.a));
  assert.deepEqual(made!.input, { name: "Tea shop site", key: "old-work:isc_a" }, "the words are not part of what the key stands for");
  assert.deepEqual(goal!.input, { recordId: "rec_new", goal: "Ten people bought tea" });
  assert.deepEqual(settled!.input, { conversationIds: ["isc_a", "isc_b"] });
});

t("when the project could not be made, the card stays, the reason shows and the words are kept", { fail: ["shell.project.start"] }, async (h) => {
  await h.page.click('[data-act="old-open"]');
  await h.page.fill(".x7-olddone", "Ten people bought tea");
  await h.page.click('[data-act="old-make"]');
  assert.equal(await h.page.textContent('.x7-old [role="alert"]'), "The server said no.");
  assert.equal(await h.page.inputValue(".x7-olddone"), "Ten people bought tea");
  assert.deepEqual(await names(h), ["shell.project.start"], "nothing was put away");
});

t("a second try after the card could not be put away opens the project that was made, also with other words", { fail: ["shell.old_work.settle"] }, async (h) => {
  await h.page.click('[data-act="old-open"]');
  await h.page.click('[data-act="old-make"]');
  await h.page.waitForSelector('.x7-old [role="alert"]');
  await h.page.fill(".x7-olddone", "Ten people bought tea");
  await h.page.evaluate(() => void (window.__shell.fail.length = 0));
  await h.page.click('[data-act="old-make"]');
  await h.page.waitForSelector('[data-stub="room"]');
  assert.deepEqual(await names(h), ["shell.project.start", "shell.project.goal", "shell.old_work.settle", "shell.project.goal", "shell.old_work.settle"], "one project, asked for once");
  const goals = (await acts(h)).filter((a) => a.a === "shell.project.goal").map((a) => (a.input as { goal: string }).goal);
  assert.deepEqual(goals, ["The site sells tea", "Ten people bought tea"], "the project gets the newer words");
});

t("Make them projects makes each once, also when pressed twice", {}, async (h) => {
  await h.page.evaluate(() => {
    const b = document.querySelector<HTMLElement>('[data-act="old-all"]')!;
    b.click();
    b.click();
  });
  await h.page.waitForFunction(() => window.__shell.acts.filter((a) => a.a === "shell.old_work.settle").length === 2);
  assert.deepEqual(await names(h), ["shell.project.start", "shell.project.goal", "shell.old_work.settle", "shell.project.start", "shell.old_work.settle"]);
});

const first: Project = { id: "prj_new", short: "Tax papers", title: "Tax papers", team: [], num: "", of: "", trend: "", line: "", spent: 0, running: 0 };
t("when one of them could not be made, the others are, and Home says so with a way to try again", { fail: ["shell.project.goal"], reads: { "test.after shell.project.start": { "shell.projects": [first] } } }, async (h) => {
  await h.page.click('[data-act="old-all"]');
  await h.page.waitForSelector('.x7-olderr[role="alert"]');
  assert.equal(await h.page.locator('.x7-panel:not(.x7-was)').count(), 1, "the project that was made is there");
  assert.match((await h.page.textContent(".x7-olderr")) ?? "", /^The server said no\./);
  const settled = async () => (await acts(h)).filter((a) => a.a === "shell.old_work.settle").map((a) => (a.input as { conversationIds: string[] }).conversationIds[0]);
  assert.deepEqual(await settled(), ["isc_c"], "one that fails does not hold up the next");
  await h.page.evaluate(() => void (window.__shell.fail.length = 0));
  await h.page.locator(".x7-olderr button").focus();
  await h.page.keyboard.press("Enter");
  await h.page.waitForFunction(() => window.__shell.acts.some((a) => a.a === "shell.old_work.settle" && (a.input as { conversationIds: string[] }).conversationIds[0] === "isc_a"));
  await h.page.waitForFunction(() => !document.querySelector(".x7-olderr"));
});

t("when no chat comes back, Continue says so instead of doing nothing", { reads: { "test.answer shell.old_work.continue": { threadId: "" } } }, async (h) => {
  await h.page.click('[data-act="old-open"]');
  await h.page.locator('[data-act="old-continue"]').first().click();
  assert.equal(await h.page.textContent('.x7-old [role="alert"]'), "Couldn't open the chat. Try again.");
});

t("Continue opens that old chat as a live one with the Assistant", {}, async (h) => {
  await h.page.click('[data-act="old-open"]');
  await h.page.locator('[data-act="old-continue"]').nth(1).focus();
  await h.page.keyboard.press("Enter");
  await h.page.waitForSelector('[data-stub="room"]');
  const go = (await acts(h)).find((a) => a.a === "shell.old_work.continue")!.input as { conversationId: string; spaceId: string; agentId: string };
  assert.equal(go.conversationId, "isc_b");
  assert.ok(go.spaceId && go.agentId);
});

const company = { "shell.old_work": { work: [] }, "session.spaces": [{ id: "northwind", name: "Northwind", active: true }, { id: "spc_own", name: "Personal", active: false, chats: true }] };
const told = (h: Harness) => h.page.evaluate(() => window.__shell.actions.filter((a) => a["type"] === "old-chats-told").length);

t("a company's Home says once where the person's own old chats are, and leads there", { reads: company }, async (h) => {
  const line = h.page.locator("[data-oldchats]");
  assert.equal((await line.locator("span").textContent())?.trim(), "Your old chats are yours alone. You find them in Personal, on this computer.");
  assert.equal(await told(h), 1);
  await line.getByRole("button", { name: "Open Personal" }).click();
  assert.deepEqual(await h.page.evaluate(() => window.__shell.actions.filter((a) => a["type"] === "open-space")), [{ type: "open-space", id: "spc_own", here: true }]);
  assert.equal(await told(h), 1, "drawing Home again does not say it again");
});

t("without the mark Home says nothing about old chats", { reads: { ...company, "session.spaces": [{ id: "spc_own", name: "Personal", active: false }] } }, async (h) => {
  assert.equal(await h.page.locator("[data-oldchats]").count(), 0);
  assert.equal(await told(h), 0);
});

t("while something covers Home the line does not count as seen; back on Home it does", { reads: company, place: "w/forum" }, async (h) => {
  await h.page.waitForFunction(() => window.__shell.log.includes("mount forum"));
  await h.page.waitForSelector("[data-oldchats]", { state: "attached" });
  assert.equal(await told(h), 0);
  await h.page.evaluate(() => window.__shell.surface.update({ place: "" } as never));
  await h.page.waitForFunction(() => window.__shell.actions.some((a) => a["type"] === "old-chats-told"));
  assert.equal(await told(h), 1);
});

t("on an empty Home nothing stands over the line, also with talks above the box", { width: 420, height: 900, counts: { needs: 0 }, reads: { ...company, "shell.projects": [], "shell.screens": null, "shell.asks": [] } }, async (h) => {
  const go = h.page.locator("[data-oldchats] button");
  await go.waitFor();
  await h.page.waitForSelector(".v2-begin");
  assert.equal(await go.evaluate((b) => { const r = b.getBoundingClientRect(); return b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); }), true);
});
