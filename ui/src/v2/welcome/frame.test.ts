// The page of the way in, in a real browser with stand-in steps: the order, coming back, and what a person is told when something fails.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import type { Browser, Page } from "playwright-core";
import type { Opts } from "./tests/page-entry.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const css = (f: string): string => fs.readFileSync(path.join(here, f), "utf8").replace(/^@import.*$/gm, "");
let browser: Promise<Browser> | null = null, script: Promise<string> | null = null;
after(async () => { await (await browser)?.close(); });

async function start(o: Opts = {}): Promise<{ page: Page; errors: string[] }> {
  browser ??= chromium.launch({ args: ["--no-sandbox"] });
  script ??= build({ entryPoints: [path.join(here, "tests/page-entry.ts")], bundle: true, write: false, format: "iife", target: "es2022" }).then((r) => r.outputFiles[0]!.text);
  const page = await (await browser).newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(4000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.setContent(`<style>html,body{margin:0}${css("../tokens.css")}${css("../faces/faces.css")}${css("welcome.css")}</style><div id="app" class="v2" style="height:100vh"></div>`);
  await page.addScriptTag({ content: await script });
  await page.evaluate((x) => window.start(x), o);
  return { page, errors };
}
const at = (p: Page, step: string): Promise<unknown> => p.waitForSelector(`.v2-welcome[data-step=${step}]`);
const press = (p: Page, sel: string): Promise<void> => p.click(`.under .lay.on ${sel}`);

test("from the first page to home, and the facts arrive", async () => {
  const { page, errors } = await start();
  for (const s of ["door", "you", "key", "license", "face", "ai", "chats", "knows"]) {
    await at(page, s);
    assert.equal(await page.textContent("h1"), `${s} <b> soft`); // the words are text, never markup
    await press(page, ".go");
  }
  await at(page, "home");
  const w = await page.evaluate(() => ({ actions: window.__w.actions, last: window.__w.saves.at(-1), aborted: window.__w.aborted.length }));
  assert.deepEqual(w.actions, [{ type: "welcome-done", agent: { id: "a1", name: "Sage", face: "f.dome.sky.sprout" } }]);
  assert.equal(w.last?.at, "home");
  assert.equal(w.aborted, 8);
  assert.deepEqual(errors, []);
  await page.close();
});

test("back goes one step back, and never past the account", async () => {
  const { page } = await start();
  await press(page, ".go");
  await at(page, "you");
  await press(page, "[data-back]");
  await at(page, "door");
  await press(page, ".go");
  await press(page, ".go");
  await press(page, ".go");
  await at(page, "license");
  assert.equal(await page.locator(".under .lay.on [data-back]").count(), 0);
  await page.close();
});

test("coming back opens the step the person was at; at home it ends at once", async () => {
  const facts = { how: "new", name: "Maya" } as const;
  const a = await start({ claimed: true, saved: { at: "ai", facts } });
  await at(a.page, "ai");
  assert.deepEqual(await a.page.evaluate(() => window.__w.opened), ["ai"]);
  await a.page.close();
  const b = await start({ claimed: true, saved: { at: "home", facts } });
  await b.page.waitForFunction(() => window.__w.actions.length === 1);
  assert.deepEqual(await b.page.evaluate(() => window.__w.opened), []);
  await b.page.close();
});

test("when the place can not be read, it asks again and starts nothing over", async () => {
  const { page } = await start({ claimed: true, savedFails: 1, saved: { at: "chats", facts: { how: "new", name: "Maya" } } });
  await page.waitForSelector("[role=alert]");
  assert.deepEqual(await page.evaluate(() => [window.__w.opened, window.__w.saves]), [[], []]);
  await press(page, ".go");
  await at(page, "chats");
  await page.close();
});

test("Try again is pressed once: a second press while the answer is on its way does nothing", async () => {
  const { page } = await start({ claimed: true, savedFails: 1, savedHeld: true, saved: { at: "chats", facts: { how: "new", name: "Maya" } } });
  await page.waitForSelector("[role=alert]");
  await page.evaluate(() => { const b = document.querySelector<HTMLButtonElement>(".under .lay.on .go")!; b.click(); b.click(); });
  assert.equal(await page.evaluate(() => window.__w.asked), 2); // the first look, and one more
  await page.evaluate(() => window.__w.answer());
  await at(page, "chats");
  assert.deepEqual(await page.evaluate(() => window.__w.opened), ["chats"]);
  await page.close();
});

test("a save that never answers keeps nobody out of Home", async () => {
  const { page } = await start({ claimed: true, saveHangs: true, saved: { at: "ai", facts: { how: "new", name: "Maya" } } });
  await press(page, "[data-later]");
  await at(page, "home");
  assert.deepEqual(await page.evaluate(() => window.__w.actions), []);
  await page.evaluate(() => { window.__w.tick(5000); window.__w.tick(5000); });
  assert.deepEqual(await page.evaluate(() => window.__w.actions.map((x) => x.type)), ["welcome-done"]);
  await page.close();
});

test("a step that breaks says so and can be tried again", async () => {
  const { page } = await start({ breaks: "door" });
  await page.waitForSelector("[role=alert]");
  assert.equal((await page.evaluate(() => window.__w.actions[0]))?.["type"], "failed");
  await press(page, ".go");
  await page.waitForFunction(() => window.__w.opened.length === 1);
  await page.close();
});

test("a step that was left can not move the page any more", async () => {
  const { page } = await start();
  await press(page, ".go");
  await at(page, "you");
  await page.evaluate(() => {
    const old = window.__w.ctx.door!;
    old.after(10, () => old.head("late"));
    old.head("late");
    old.done();
    window.__w.tick(1000);
  });
  assert.equal(await page.textContent("h1"), "you <b> soft");
  assert.deepEqual(await page.evaluate(() => window.__w.opened), ["door", "you"]);
  await page.close();
});

test("no chat finder: the chats page still opens, to ask what the person does; later on the AI goes home", async () => {
  const facts = { how: "new", name: "Maya" } as const;
  const a = await start({ claimed: true, chats: false, saved: { at: "ai", facts } });
  await press(a.page, ".go");
  await at(a.page, "chats");
  await a.page.close();
  const b = await start({ claimed: true, saved: { at: "ai", facts } });
  await press(b.page, "[data-later]");
  await at(b.page, "home");
  await b.page.close();
});

test("the light switch changes the page and tells the app; the keyboard lands on the new page", async () => {
  const { page } = await start();
  await page.click(".sun");
  assert.equal(await page.getAttribute("#app", "data-theme"), "dark");
  assert.equal(await page.getAttribute(".sun", "aria-label"), "Light");
  assert.deepEqual(await page.evaluate(() => window.__w.actions), [{ type: "theme", theme: "dark" }]);
  await page.focus(".under .lay.on .go");
  await page.keyboard.press("Enter");
  await at(page, "you");
  assert.equal(await page.evaluate(() => document.activeElement?.tagName), "H1");
  await page.close();
});
