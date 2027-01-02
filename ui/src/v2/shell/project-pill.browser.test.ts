/* A project main chat: the pill with faces, goal and progress, and the thread list that hides and comes back (vyre-chat-feel.html). */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { closeBrowser, openSurface } from "../harness/browser.ts";

after(() => closeBrowser());

/** What this test uses of the page beyond the harness own type. */
interface Page {
  setDefaultTimeout(ms: number): void;
  waitForSelector(sel: string): Promise<unknown>;
  screenshot(o: { path: string }): Promise<unknown>;
  $eval<T>(sel: string, fn: (e: Element) => T): Promise<T>;
  $$eval<T>(sel: string, fn: (all: Element[]) => T): Promise<T>;
}

test("the pill says who and how far, and the thread list hides and comes back", async () => {
  const s = await openSurface("shell", { size: { width: 1440, height: 900 }, now: "2026-12-17T09:00:00Z" });
  const page = s.page as unknown as Page;
  page.setDefaultTimeout(5000);
  await page.waitForSelector(".x7-scrn");
  await s.click(".x7-panel[data-id=\"web\"] .x7-pn");
  await page.waitForSelector(".rm-side");
  const pill = await page.$eval(".x7-cap.tw-cap", (e) => (e.textContent ?? "").replace(/\s+/g, " "));
  assert.ok(pill.includes("New site") && pill.includes("4 of 9 tasks") && pill.includes("On pace"), pill);
  await page.screenshot({ path: ".shots/project-pill.png" });
  await s.click('.rm-tlist[data-act="list-toggle"][aria-pressed="true"]');
  await page.waitForSelector('.rm-tlist[aria-pressed="false"]');
  assert.equal(await page.$$eval(".rm-side", (a) => a.length), 0, "the list is gone");
  assert.match(await page.$eval(".rm-tlist", (e) => e.getAttribute("title") ?? ""), /^Show threads, 3 threads open \(/);
  await page.screenshot({ path: ".shots/project-pill-hidden.png" });
  await s.click(".rm-tlist");
  await page.waitForSelector(".rm-side");
});

test("the pill starts where the message box starts, with the arrow before it and, in a chat with one agent, without", async () => {
  const s = await openSurface("shell", { size: { width: 1440, height: 900 }, now: "2026-12-17T09:00:00Z" });
  const page = s.page as unknown as Page;
  page.setDefaultTimeout(5000);
  await page.waitForSelector(".x7-scrn");
  await s.click(".x7-panel[data-id=\"web\"] .x7-pn");
  await page.waitForSelector(".rm-side");
  const off = () =>
    page.$eval(".tw-pillpath > .tw-cap", (e) => Math.round(e.getBoundingClientRect().left - document.querySelector(".rm-comp")!.getBoundingClientRect().left));
  assert.ok(Math.abs(await off()) <= 2, `with the arrow: ${await off()}px off`);
  // the sample has no chat with one agent, whose path is the pill alone
  await page.$eval(".tw-pillpath", (e) => {
    while (e.firstElementChild && !e.firstElementChild.classList.contains("tw-cap")) e.firstElementChild.remove();
  });
  assert.ok(Math.abs(await off()) <= 2, `without the arrow: ${await off()}px off`);
  await s.close();
});
