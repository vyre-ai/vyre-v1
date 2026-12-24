// Work (L57): the prototype's 31 behaviour checks (scratchpad/proc/test.mjs), ported to run on the sample provider in headless Chromium.
// The surface and its sample are bundled into one page (tests/page.ts); each check mounts fresh, presses real buttons and reads the real DOM, so layout-dependent checks (the pointer, the scroll) mean something.
import test from "node:test";
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import type { Browser, Page } from "playwright-core";
import { buildPage } from "./tests/page.ts";
import { normalizeStart } from "./start.ts";
import { keyMessages, pointOf } from "./liveview.ts";

type BootOpts = { view?: string; id?: string; theme?: "light" | "dark"; start?: string[]; width?: number; evil?: boolean };
const ms = (n: number): Promise<void> => new Promise((r) => setTimeout(r, n));

let browser: Browser;
let page: Page;
const errors: string[] = [];

/** CHROME_BIN, else the headless shell playwright installed, else playwright's own default. */
function chromePath(fallback: string): string {
  if (process.env["CHROME_BIN"]) return process.env["CHROME_BIN"];
  const root = join(process.env["PLAYWRIGHT_BROWSERS_PATH"] || join(homedir(), ".cache", "ms-playwright"));
  try {
    for (const d of readdirSync(root).filter((x) => x.startsWith("chromium_headless_shell"))) {
      const exe = join(root, d, "chrome-headless-shell-linux64", "chrome-headless-shell");
      if (existsSync(exe)) return exe;
    }
  } catch {
    return fallback;
  }
  return fallback;
}

test.before(async () => {
  const { chromium } = await import("playwright-core");
  browser = await chromium.launch({ executablePath: chromePath(chromium.executablePath()), args: ["--no-sandbox"] });
  page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.setContent(await buildPage());
});
test.after(async () => {
  await browser?.close();
});

const load = async (o: BootOpts = {}): Promise<void> => {
  await page.evaluate((x) => window.__boot(x), { view: "work", theme: "light" as const, ...o });
  await page.waitForSelector(".w-root, .w-list");
  await ms(30);
};
const click = async (sel: string): Promise<void> => {
  await page.evaluate((s) => {
    const n = document.querySelector<HTMLElement>(s);
    if (!n) throw new Error("missing " + s);
    n.click();
  }, sel);
  await ms(30);
};
const txt = (sel: string): Promise<string | null> => page.evaluate((s) => document.querySelector(s)?.textContent ?? null, sel);
const count = (sel: string): Promise<number> => page.evaluate((s) => document.querySelectorAll(s).length, sel);
const has = (sel: string): Promise<boolean> => page.evaluate((s) => !!document.querySelector(s), sel);
const typeLine = async (v: string): Promise<void> => {
  await page.evaluate((x) => {
    const i = document.querySelector<HTMLInputElement>("[data-in=term]")!;
    i.value = x;
    i.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  }, v);
  await ms(40);
};

test("1. a sleeping tab wakes", async () => {
  await load({ id: "ads" });
  assert.equal(await count(".w-tab.zz"), 1, "ads has an asleep tab");
  await click(".w-tab.zz");
  assert.match((await txt(".w-main")) ?? "", /Asleep since 12:40/, "pressing it shows Asleep since");
  await ms(1300);
  assert.ok(!/Asleep since/.test((await txt(".w-main")) ?? ""), "it wakes after a moment");
  assert.equal(await count(".w-tab.zz"), 0);
});

test("2. control, and giving back", async () => {
  await load();
  assert.match((await txt(".w-cap")) ?? "", /Sage is checking 94 new emails/, "the capsule starts with Sage checking");
  await click("[data-a=whand]");
  assert.match((await txt(".w-cap")) ?? "", /You have control/);
  assert.ok(await has(".w-tab.on.me"), "the tab in front carries the person's ring");
  await click("[data-a=whand]");
  assert.match((await txt(".w-cap")) ?? "", /Sage continues from row \d+/);
  await click(".w-pg");
  assert.match((await txt(".w-cap")) ?? "", /You have control/, "pressing in the page takes control");
});

test("3. typing in a terminal under control", async () => {
  await load();
  await click(".w-tab[data-id=x2]");
  await click("[data-a=whand]");
  assert.equal(await count(".g-prompt input"), 1, "the terminal has an input under control");
  await typeLine("ls");
  assert.match((await txt(".g-tout")) ?? "", /dist\s+node_modules/, "ls prints files");
  await typeLine("foo bar");
  assert.match((await txt(".g-tout")) ?? "", /command not found: foo/, "an unknown command is said plainly");
  assert.ok(await page.evaluate(() => document.querySelector(".g-tout")!.lastElementChild!.classList.contains("g-prompt")), "the prompt follows the last output");
});

test("4. close a tab and restore it", async () => {
  await load();
  const before = await count(".w-tab");
  await click(".w-tab[data-id=t4] .w-x");
  assert.equal(await count(".w-tab"), before - 1, "closing a tab removes it");
  await click("[data-a=wplus]");
  assert.equal(await count(".w-menu .w-mi"), 3, "the plus menu has three rows");
  await click("[data-a=wsub]");
  assert.equal(await count(".w-menu [data-a=wrest]"), 4, "recently closed lists four");
  assert.match((await txt(".w-menu [data-a=wrest]")) ?? "", /Google Calendar/, "the newest closed is on top");
  await click(".w-menu [data-a=wrest]");
  assert.equal(await count(".w-tab"), before, "restoring brings the tab back");
  assert.equal(await count(".w-menu"), 0);
});

test("5. the plus menu: a new tab, a new terminal", async () => {
  await load();
  await click("[data-a=wplus]");
  await click("[data-a=wnew]");
  assert.match((await txt(".w-tab.on")) ?? "", /New tab/, "New tab opens and is in front");
  await click("[data-a=wplus]");
  await click("[data-a=wnewterm]");
  assert.equal(await count(".g-prompt input"), 1, "a new terminal takes typing");
  assert.match((await txt(".w-tab.on")) ?? "", /zsh/);
  assert.ok(await page.evaluate(() => document.activeElement?.getAttribute("data-in") === "term"), "and the cursor is in it");
});

test("6. start tokens, the hand, the pointer, no word buttons", async () => {
  await load({ start: ["ctl=agent"] });
  assert.match((await txt(".w-cap")) ?? "", /Sage is checking/);
  assert.ok(await page.evaluate(() => getComputedStyle(document.querySelector("[data-ptr]")!).display === "block"), "the agent's pointer is on the page");
  assert.ok(!(await page.evaluate(() => document.querySelector("[data-a=whand]")!.classList.contains("on"))), "the hand is not lit");
  assert.equal(await count(".w-cap button"), 1, "the capsule has no word buttons, only the chat");
  await load({ start: ["ctl=me"] });
  assert.match((await txt(".w-cap")) ?? "", /You have control/);
  assert.ok(await page.evaluate(() => document.querySelector("[data-a=whand]")!.classList.contains("on")), "ctl=me lights the hand");
  assert.ok(await page.evaluate(() => getComputedStyle(document.querySelector("[data-ptr]")!).display === "none"), "no pointer while the person has control");
  await load({ view: "processes" });
  assert.equal(await count(".w-root"), 1, "every view but the list mounts work");
  await load({ view: "screens", start: ["open=mt"] });
  assert.equal(await count(".g-term"), 1, "the old open=mt token picks the terminal");
  await load({ view: "screens", start: ["control"] });
  assert.match((await txt(".w-cap")) ?? "", /You have control/, "the old control token maps to ctl=me");
  assert.deepEqual(normalizeStart(["control", "open=sa", "still"]), ["ctl=me", "tab=3", "still"]);
});

test("7. the whole thing asleep, and wake", async () => {
  await load({ start: ["asleep"] });
  assert.match((await txt(".w-main")) ?? "", /Asleep\. Wakes when someone needs it\./);
  await click("[data-a=wwake]");
  assert.equal(await count(".g-page"), 1, "Wake returns the page");
  assert.ok((await page.evaluate(() => window.__log.map((l) => JSON.stringify(l.value)))).some((v) => v.includes('"wake"')), "the shell is told");
});

test("8. the list across projects", async () => {
  await load({ view: "list" });
  assert.equal(await count(".w-row"), 6, "the list has six rows");
  assert.match((await txt(".w-ll")) ?? "", /4 awake, 2 asleep/);
  await click(".w-row[data-id=ads]");
  assert.deepEqual(await page.evaluate(() => window.__log.at(-1)), { kind: "open", value: { kind: "work", id: "ads" } });
});

test("9. the last row can scroll clear of the capsule, and nothing threw", async () => {
  await load({ start: ["still"] });
  const sc = await page.evaluate(() => {
    const p = document.querySelector(".w-pg")!;
    return [p.scrollHeight, p.clientHeight];
  });
  assert.ok(sc[0]! > sc[1]!, `the page scrolls ${JSON.stringify(sc)}`);
  assert.deepEqual(errors, []);
});

test("10. the capsule says what the shell needs: take, give back, close, chat", async () => {
  await load();
  await click("[data-a=whand]");
  await click(".w-ct");
  await click(".w-tab[data-id=t4] .w-x");
  await click("[data-a=wchat]");
  const log = await page.evaluate(() => window.__log.map((l) => JSON.stringify(l.value)));
  assert.deepEqual(log, ['{"type":"control","id":"calls"}', '{"type":"giveback","id":"calls"}', '{"type":"close","id":"t4"}', '{"kind":"room","id":"calls"}']);
});

test("11. the sign-in sheet, and the finished job", async () => {
  await load({ id: "ads", start: ["signin", "still"] });
  assert.match((await txt(".w-sheet")) ?? "", /Meta needs your sign-in/);
  await click("[data-a=wmychrome]");
  assert.match((await txt(".w-cap")) ?? "", /Otto runs it in your Chrome/);
  await load({ start: ["done", "still"] });
  assert.match((await txt(".g-fin")) ?? "", /Finished at 13:02/);
  assert.ok(await has(".w-tab.on.zz"), "a finished job is greyed in the strip");
});

test("12. text from data is set as text, never as markup", async () => {
  await load({ start: ["still"], evil: true });
  assert.equal(await count(".w-root svg[onload], .w-cap b"), 0);
  assert.match((await txt(".w-tt")) ?? "", /<svg onload=/);
  assert.match((await txt(".w-cap")) ?? "", /<b id=pwn>/);
  assert.equal(await page.evaluate(() => (window as unknown as { __pwn?: number }).__pwn), undefined);
});

test("13. dark mode and a narrow window fold the strip to icons", async () => {
  await load({ theme: "dark", width: 600, start: ["still"] });
  assert.equal(await page.evaluate(() => document.querySelector(".v2-work")!.getAttribute("data-theme")), "dark");
  assert.ok((await count(".w-tab")) > 0);
  const hidden = await page.evaluate(() => Array.from(document.querySelectorAll<HTMLElement>(".w-tab:not(.on) .w-tt")).every((n) => getComputedStyle(n).display === "none"));
  assert.ok(hidden, "an inactive tab shows its icon only when narrow");
});

test("the live view's pure parts: where a press lands, which keys go to the page", () => {
  assert.deepEqual(pointOf(640, 400, { width: 1280, height: 800 }), { x: 640, y: 400 });
  assert.deepEqual(pointOf(0, 0, { width: 2000, height: 800 }, { width: 1280, height: 800 }), { x: 0, y: 0 }, "a press on a bar goes to the nearest edge");
  assert.deepEqual(keyMessages({ key: "a" }), [{ t: "type", text: "a" }]);
  assert.deepEqual(keyMessages({ key: "Escape" }), []);
  assert.equal(keyMessages({ key: "Enter" }).length, 2);
});

