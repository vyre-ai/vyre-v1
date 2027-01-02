// The top bar of a chat: the thread list at the left, and at the right only the three dots, the work and the close button. What a button opens stands right under it.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { closeBrowser, openSurface } from "../harness/browser.ts";

test.after(closeBrowser);

const SHOTS = process.env["VYRE_SHOTS"];
interface Box { act: string; left: number; right: number; top: number; bottom: number }
interface Page { screenshot(): Promise<Buffer>; waitForTimeout(ms: number): Promise<void>; evaluate<T>(what: string): Promise<T> }

const BUTTONS = `[...document.querySelectorAll(".sg-pane :is(.sg-ph,.rm-head) button[data-act]")]
  .filter((e) => e.offsetParent && !e.closest(".rm-pop,.rm-menu"))
  .map((e) => { const r = e.getBoundingClientRect(); return { act: e.dataset.act, left: r.left, right: r.right, top: r.top, bottom: r.bottom }; })
  .filter((b) => b.top < 120).sort((a, b) => a.left - b.left)`;
const boxOf = (selector: string): string => `(() => { const r = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect(); return r ? { act: "", left: r.left, right: r.right, top: r.top, bottom: r.bottom } : null; })()`;

// where things stand is the same in the dark: it is opened only for its pictures
for (const theme of SHOTS ? (["light", "dark"] as const) : (["light"] as const)) for (const width of [1440, 640]) {
  for (const [name, open] of [["project", `.x7-panel[data-id="web"] .x7-pn`], ["agent", `[data-act="recent-open"][data-id="th_key"]`]] as const) {
    test(`${name} chat, ${width} wide, ${theme}`, { timeout: 60_000 }, async () => {
      const s = await openSurface("shell", { size: { width, height: 800 }, theme, now: "2026-12-17T09:00:00Z" });
      try {
        const page = s.page as unknown as Page;
        const shot = async (what: string): Promise<void> => {
          if (!SHOTS) return;
          mkdirSync(SHOTS, { recursive: true });
          writeFileSync(`${SHOTS}/${name}-${what}-${width}-${theme}.png`, await page.screenshot());
        };
        // the chat rooms own sample has one agents chat; a line of Recent is pointed at it
        await page.evaluate(`document.querySelector('[data-act="recent-open"][data-id="ch_price"]').dataset.id = "th_key"`);
        await s.click(open);
        await page.waitForTimeout(1200);
        const buttons = await page.evaluate<Box[]>(BUTTONS);
        await shot("head");
        const middle = width / 2;
        const right = buttons.filter((b) => b.left > middle).map((b) => b.act);
        assert.ok(right.length <= 3, "at most three buttons at the right: " + right.join(", "));
        assert.ok(right.includes("cmopen"), "the three dots are at the right");
        const list = buttons.find((b) => b.act === "menu" || b.act === "list-toggle");
        if (name === "project") assert.ok(list && list.left < middle, "the thread list button is at the left");

        await s.click(`.rm-head [data-act="cmopen"]`);
        await page.waitForTimeout(400);
        await shot("dots");
        await standsUnder(page, buttons.find((b) => b.act === "cmopen")!, ".rm-dots .rm-chat", width);
        await s.click(`.rm-head [data-act="cmopen"]`);
        if (list?.act === "menu") {
          await s.click(`.rm-head [data-act="menu"]`);
          await page.waitForTimeout(400);
          await shot("threads");
          await standsUnder(page, list, ".rm-head .rm-menu", width);
        }
      } finally {
        await s.close();
      }
    });
  }
}

async function standsUnder(page: Page, button: Box, panel: string, width: number): Promise<void> {
  const box = await page.evaluate<Box | null>(boxOf(panel));
  assert.ok(box, panel + " is open");
  assert.ok(box.top >= button.bottom - 2 && box.top - button.bottom < 24, `${panel} starts right under its button: ${button.bottom} then ${box.top}`);
  assert.ok(box.left < button.right && box.right > button.left, panel + " is in line with its button");
  assert.ok(box.left >= 0 && box.right <= width && box.bottom <= 800, panel + " is not cut off");
}
