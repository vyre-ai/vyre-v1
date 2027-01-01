/* Home\x27s message box: the options button as drawn, and what its menu opens (vyre-chat-feel.html). */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { closeBrowser, openSurface } from "../harness/browser.ts";

after(() => closeBrowser());

interface Page {
  setDefaultTimeout(ms: number): void;
  waitForSelector(sel: string): Promise<unknown>;
  screenshot(o: { path: string }): Promise<unknown>;
  $eval<T>(sel: string, fn: (e: Element) => T): Promise<T>;
  $$eval<T>(sel: string, fn: (all: Element[]) => T): Promise<T>;
}

test("the options button opens who answers, AI accounts and folders, and who answers opens the @ list", async () => {
  const s = await openSurface("shell", { size: { width: 1440, height: 900 }, now: "2026-12-17T09:00:00Z" });
  const page = s.page as unknown as Page;
  page.setDefaultTimeout(5000);
  await page.waitForSelector(".x7-scrn");
  assert.equal(await page.$$eval(".x7-scrn button", (a) => a.filter((b) => b.textContent === "Today").length), 0);
  await s.click(".sg-dockbar [data-act=\"open-folder\"]");
  await page.waitForSelector(".x7-folders");
  const rows = await page.$eval(".x7-folders", (e) => (e.textContent ?? ""));
  assert.ok(rows.includes("Choose who answers") && rows.includes("AI accounts"), rows);
  await page.screenshot({ path: ".shots/box-options.png" });
  await s.click("[data-act=\"box-who\"]");
  assert.equal(await page.$eval(".x7-field", (e) => (e as HTMLTextAreaElement).value), "@");
  await page.waitForSelector(".v2-at");
  await page.screenshot({ path: ".shots/box-who.png" });
  assert.match(await page.$eval(".v2-at", (e) => e.textContent ?? ""), /Mira/);
});
