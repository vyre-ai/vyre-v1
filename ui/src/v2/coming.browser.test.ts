// The line about old chats coming in, as a person meets it: it stays on the screen, names are only text, and its buttons work.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const here = path.dirname(fileURLToPath(import.meta.url));

async function page(theme: "light" | "dark", width: number) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "coming-"));
  test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, "entry.ts"), [`import ${JSON.stringify(path.join(here, "tokens.css"))};`, `import ${JSON.stringify(path.join(here, "coming.css"))};`, `import { mountComing, tell, tellChanged } from ${JSON.stringify(path.join(here, "coming.ts"))};`, `Object.assign(window, { mountComing, tell, tellChanged });`].join("\n"));
  await build({ entryPoints: [path.join(dir, "entry.ts")], outfile: path.join(dir, "out.js"), bundle: true, format: "iife" });
  const pw = await import("playwright-core");
  const browser = await pw.chromium.launch({ args: ["--no-sandbox"] });
  const p = await browser.newPage({ viewport: { width, height: 700 } });
  await p.setContent("<body></body>");
  await p.addStyleTag({ path: path.join(dir, "out.css") });
  await p.addScriptTag({ path: path.join(dir, "out.js") });
  await p.evaluate((t) => (window as never as { mountComing(d: unknown, t: string): void }).mountComing(document.body, t), theme);
  const tell = (c: object | null) => p.evaluate((v) => {
    const w = window as never as { tell(c: unknown): void; pressed: number };
    w.tell(v && { ...v, again: () => (w.pressed = (w.pressed ?? 0) + 1) });
  }, c);
  return { p, tell, close: () => browser.close() };
}

test("the count, the wait, and the names with Try again, inside a phone screen", async () => {
  const s = await page("dark", 420);
  const text = () => s.p.evaluate(() => (document.body as HTMLElement).innerText.replace(/\s+/g, " ").trim());
  assert.equal(await text(), "");
  await s.tell({ total: 500, in: 312, state: "running", missed: [] });
  assert.equal(await text(), "312 of 500 chats");
  await s.tell({ total: 500, in: 312, state: "waiting", missed: [] });
  assert.equal(await text(), "312 of 500 chats. Trying the rest again soon.");
  const names = ["<img src=x onerror=alert(1)>", ...Array.from({ length: 299 }, (_, i) => `Chat ${i}`)];
  await s.tell({ total: 500, in: 200, state: "ended", missed: names });
  assert.match(await text(), /^300 chats did not come\./);
  const got = await s.p.evaluate(() => {
    const box = document.querySelector(".v2-coming")!.getBoundingClientRect();
    return { img: document.querySelectorAll("img").length, rows: document.querySelectorAll(".v2-coming li").length, inside: box.top >= 0 && box.left >= 0 && box.right <= innerWidth && box.bottom <= innerHeight };
  });
  assert.deepEqual(got, { img: 0, rows: 300, inside: true });
  await s.p.click("text=Try again");
  assert.equal(await s.p.evaluate(() => (window as never as { pressed: number }).pressed), 1);
  await s.p.click("[aria-label=Dismiss]");
  assert.equal(await text(), "");
  await s.close();
});

test("all in: it says so and can be put away, and a later run shows again", async () => {
  const s = await page("light", 1440);
  await s.tell({ total: 1, in: 1, state: "ended", missed: [] });
  assert.equal(await s.p.innerText(".v2-coming"), "1 chat is in.");
  await s.tell({ total: 2, in: 1, state: "ended", missed: ["Notes"] });
  assert.match(await s.p.innerText(".v2-coming"), /^1 chat did not come\./);
  await s.p.click("[aria-label=Dismiss]");
  await s.tell({ total: 2, in: 1, state: "running", missed: [] });
  assert.equal(await s.p.innerText(".v2-coming"), "1 of 2 chats");
  await s.close();
});

test("what Vyre changed by itself stands above the chats line, with Undo, on a phone", async () => {
  const s = await page("light", 420);
  await s.p.evaluate(() => {
    const w = window as never as { tellChanged(c: unknown): void; undone: number };
    w.tellChanged({ words: "Your time zone is now Bangkok, as on this computer.", undo: () => (w.undone = (w.undone ?? 0) + 1) });
  });
  await s.tell({ total: 2, in: 1, state: "running", missed: [] });
  assert.match((await s.p.innerText(".v2-coming")).replace(/\s+/g, " "), /^Your time zone is now Bangkok, as on this computer\. Undo 1 of 2 chats$/);
  if (process.env["SHOT"]) await s.p.screenshot({ path: process.env["SHOT"] });
  await s.p.click("text=Undo");
  assert.equal(await s.p.evaluate(() => (window as never as { undone: number }).undone), 1);
  await s.p.click("[aria-label=Dismiss]");
  assert.equal(await s.p.innerText(".v2-coming"), "1 of 2 chats");
  await s.close();
});
