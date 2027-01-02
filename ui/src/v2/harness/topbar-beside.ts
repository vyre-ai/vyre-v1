// Opens a chat beside the browser at three widths and checks its top line. One test file for each kind of chat, so each stays well under the time limit.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { openSurface } from "./browser.ts";

const SHOTS = process.env["VYRE_SHOTS"];
interface Page { screenshot(): Promise<Buffer>; waitForTimeout(ms: number): Promise<void>; evaluate<T>(what: string): Promise<T> }
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

/** Two windows side by side: the name of the chat has the room, and the way to the browser is a line in the three dots. */
export function besideTests(name: "project" | "agent"): void {
  for (const theme of SHOTS ? (["light", "dark"] as const) : (["light"] as const)) for (const width of [1440, 1200, 1000]) {
    test(`${name} chat beside the browser, ${width} wide, ${theme}`, { timeout: 60_000 }, async () => {
      const s = await openSurface("shell", { size: { width, height: 764 }, theme, now: "2026-12-17T09:00:00Z" });
      try {
        const page = s.page as unknown as Page;
        const lines = `[...document.querySelectorAll(".sg-pane .rm-chat .cm-web")].filter((e) => e.offsetParent).length`;
        const icons = `[...document.querySelectorAll('.sg-pane .sg-ph [data-act="work"]')].filter((e) => e.offsetParent).length`;
        const dots = `.rm-head [data-act="cmopen"]`;
        await page.evaluate(`document.querySelector('[data-act="recent-open"][data-id="ch_price"]').dataset.id = "th_key"`);
        if (name === "project") await s.click(`.x7-panel[data-id="web"] .x7-pn`);
        else {
          await s.click(`[data-act="search"]`);
          await s.fill(".x7-palq", "Mira");
          await s.page.waitForFunction((() => (document.querySelector(".pal-r")?.textContent ?? "").includes("Mira")) as () => unknown);
          await s.press(".x7-palq", "Enter");
        }
        await page.waitForTimeout(1500);
        await s.click(dots);
        await page.waitForTimeout(300);
        assert.deepEqual([await page.evaluate(icons), await page.evaluate(lines)], [1, 0], "alone: the icon only");
        await s.click(dots);
        await s.click(`.sg-ph [data-act="work"]`);
        await page.waitForTimeout(1500);
        for (const long of ["Research desk", "Customer support desk"]) {
          const label = `document.querySelector(".sg-pane.x7-chatside .tw-pillpath .tw-proj bdi")`;
          await page.evaluate(`void (${label}.textContent = ${JSON.stringify(long)})`);
          await page.waitForTimeout(300);
          const [has, needs] = await page.evaluate<number[]>(`[${label}.parentElement.clientWidth, ${label}.parentElement.scrollWidth]`);
          assert.ok(has! >= needs!, `${long} is whole: ${has} of ${needs}`);
        }
        if (name === "project") {
          const over = await page.evaluate<string[]>(`(() => {
            const pane = document.querySelector(".sg-pane.x7-chatside");
            const box = (e) => e.getBoundingClientRect();
            const near = [...pane.querySelectorAll(".rm-head button")].filter((e) => e.offsetParent && !e.closest(".x7-path"));
            return [...pane.querySelectorAll(".tw-pillpath>.x7-arrow")].flatMap((a) => near.filter((n) => box(a).left < box(n).right - 1 && box(a).right > box(n).left + 1).map((n) => n.dataset.act + " " + box(a).left + " " + box(n).right));
          })()`);
          assert.deepEqual(over, [], "the arrows cover no other button");
          await s.click(`.sg-pane.x7-chatside .x7-arrow[data-id="root"]`);
          await s.waitFor(".x7-pathm [role=menuitem]");
          if (SHOTS) writeFileSync(`${SHOTS}/${name}-besidearrow-${width}-${theme}.png`, await page.screenshot());
          await s.press(".x7-pathm", "Escape");
        }
        if (SHOTS) writeFileSync(`${SHOTS}/${name}-beside-${width}-${theme}.png`, await page.screenshot());
        await s.click(dots);
        await page.waitForTimeout(300);
        assert.deepEqual([await page.evaluate(icons), await page.evaluate(lines)], [0, 1], "beside: the line only");
        if (SHOTS) writeFileSync(`${SHOTS}/${name}-besidedots-${width}-${theme}.png`, await page.screenshot());
      } finally {
        await s.close();
      }
    });
  }
}
