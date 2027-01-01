/* A thread pressed in a main chat opens in one pane beside it, and the main chat stays (team/v1/think/main-chat-and-threads.md). */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { closeBrowser, openSurface } from "../harness/browser.ts";

after(() => closeBrowser());

/** What this test uses of the page beyond the harness's own type. */
interface Page {
  setDefaultTimeout(ms: number): void;
  waitForSelector(sel: string): Promise<unknown>;
  waitForTimeout(ms: number): Promise<void>;
  screenshot(o: { path: string }): Promise<unknown>;
  $eval<T>(sel: string, fn: (e: Element) => T): Promise<T>;
  $$eval<T>(sel: string, fn: (all: Element[]) => T): Promise<T>;
}

test("a thread's line opens it beside the main chat, one at a time, and the chat stays", async () => {
  const s = await openSurface("shell", { size: { width: 1440, height: 900 }, now: "2026-12-17T09:00:00Z" });
  const page = s.page as unknown as Page;
  page.setDefaultTimeout(5000);
  await page.waitForSelector(".x7-scrn");
  await s.click('.x7-panel[data-id="web"] .x7-pn');
  const panes = () => page.$$eval(".sg-pane", (a) => a.map((e) => (e.querySelector(".sg-ph")?.textContent ?? "").trim() + " | kids " + e.querySelectorAll(".rm-kid").length));
  await page.waitForSelector(".sg-pane .rm-kid").catch(async (e) => {
    await page.screenshot({ path: ".shots/beside.png" });
    throw new Error((await panes()).join(" / "), { cause: e });
  });
  const kids = await page.$$eval(".rm-kid b", (a) => a.map((e) => e.textContent ?? ""));
  await s.click(".rm-kid >> nth=0");
  await page.waitForTimeout(800);
  if ((await panes()).length < 2) { await page.screenshot({ path: ".shots/beside.png" }); throw new Error("after press: " + (await panes()).join(" / ") + " errors " + JSON.stringify((s as never as { errors: unknown }).errors)); }
  await page.waitForTimeout(400);
  let now = await panes();
  assert.equal(now.length, 2, now.join(" / "));
  assert.ok(now[0]!.endsWith("kids " + kids.length), "the main chat is still there: " + now.join(" / "));
  assert.ok(now[1]!.startsWith("Reply to “"), "the pane says which message it replies to: " + now.join(" / "));
  const inside = () => page.$eval(".sg-pane.x7-beside", (e) => e.textContent ?? "");
  const first = await inside();
  await s.click(".rm-kid >> nth=1");
  await page.waitForTimeout(400);
  now = await panes();
  assert.equal(now.length, 2, now.join(" / "));
  assert.notEqual(await inside(), first, "the second thread took the first one's place");
  const title = await page.$eval(".x7-beside .sg-pt b", (e) => [(e as HTMLElement).offsetWidth, e.textContent]);
  assert.ok((title[0] as number) > 40, "the pane shows its heading: " + title.join(" "));
  const box = await page.$$eval(".sg-pane", (a) => a.map((e) => (e.querySelector("#rm-field") as HTMLTextAreaElement | null)?.placeholder + (e.querySelector(".v-box.one") ? " (one line)" : "")));
  assert.equal(box[1], "Reply in this thread (one line)", box.join(" / "));
  assert.ok(!box[0]!.includes("thread"), "the main chat keeps its full box: " + box.join(" / "));
  await page.screenshot({ path: ".shots/beside.png" });
});

test("a thread pressed in the list at the side opens beside the main chat too, and the chat keeps the project\x27s name", async () => {
  const s = await openSurface("shell", { size: { width: 1440, height: 900 }, now: "2026-12-17T09:00:00Z" });
  const page = s.page as unknown as Page;
  page.setDefaultTimeout(5000);
  await page.waitForSelector(".x7-scrn");
  await s.click(".x7-panel[data-id=\"web\"] .x7-pn");
  await page.waitForSelector(".sg-pane .rm-srow");
  await s.click(".rm-srow >> nth=0");
  await page.waitForSelector(".sg-pane.x7-beside");
  await page.waitForTimeout(800);
  const heads = await page.$$eval(".sg-pane", (a) => a.map((e) => (e.querySelector(".sg-ph")?.textContent ?? "").trim()));
  assert.equal(heads.length, 2, heads.join(" / "));
  assert.ok(heads[1]!.startsWith("Reply to “"), heads.join(" / "));
  const cut = await page.$eval(".sg-pane .x7-capnm b", (e) => (e as HTMLElement).scrollWidth - (e as HTMLElement).clientWidth);
  assert.ok(cut <= 0, "the main chat\x27s name is whole, cut by " + cut);
});

test("in a narrower window the main chat still shows the project\x27s whole name beside a thread", async () => {
  const s = await openSurface("shell", { size: { width: 1100, height: 900 }, now: "2026-12-17T09:00:00Z" });
  const page = s.page as unknown as Page;
  page.setDefaultTimeout(5000);
  await page.waitForSelector(".x7-scrn");
  await s.click(".x7-panel[data-id=\"web\"] .x7-pn");
  await page.waitForSelector(".sg-pane .rm-kid");
  await s.click(".rm-kid >> nth=0");
  await page.waitForSelector(".sg-pane.x7-beside");
  await page.waitForTimeout(800);
  const cut = await page.$eval(".sg-pane .x7-capnm b, .sg-pane .x7-cap b", (e) => (e as HTMLElement).scrollWidth - (e as HTMLElement).clientWidth);
  await page.screenshot({ path: ".shots/beside-narrow.png" });
  assert.ok(cut <= 0, "the main chat\x27s name is whole, cut by " + cut);
});
