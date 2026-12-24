// The taken-over terminal sheet in a real browser (owner, 1 Dec 2026, #931, rc.45 on Larkin): the first line was cut at the sheet's top edge, the text started a quarter of the way in, and the chat's right pane
// showed past the sheet's right edge. rc.46 fixed each with a unit test of its arithmetic; this walks the real sheet at 1440 x 900 with a real tmux, from the desk and from the chat's right pane, and
// measures what a person sees. Needs the production web export (VYRE_APP_DIST) and Chromium; without them it skips and says why.
import test from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { shoot } from "./support/mail-browser.ts";
import { world } from "./support/computer-tab-world.ts";

const DIR = "shots-evidence/terminal-frame";

/** Take the keyboard, print more lines than the sheet is tall (so the screen sits at its last line, the case that cut the top row) and measure the sheet. */
async function checkFrame(page: Page, name: string): Promise<void> {
  await page.getByTestId("terminal-popup").waitFor({ timeout: 20_000 });
  await page.getByTestId("terminal-take").click();
  await page.getByTestId("terminal-popup-bar").getByText("You have the keyboard").waitFor({ timeout: 10_000 });
  await page.locator('[data-testid="terminal-screen"][data-renderer="xterm"]').waitFor({ timeout: 20_000 });
  await page.keyboard.type("seq 1 300; echo whoami-line", { delay: 0 });
  await page.keyboard.press("Enter");
  await page.waitForFunction(
    () =>
      /whoami-line\n/.test(
        (document.querySelector("[data-testid=terminal-screen]") as HTMLElement | null)?.innerText ?? "",
      ),
    undefined,
    { timeout: 20_000 },
  );
  // the screen settles: its padding follows the row height once the rows are drawn
  await page.waitForTimeout(800);
  const m = await page.evaluate(() => {
    const screen = document.querySelector('[data-testid="terminal-screen"]') as HTMLElement;
    const host = document.querySelector('[data-testid="terminal-xterm"]') as HTMLElement;
    const sr = screen.getBoundingClientRect();
    const hr = host.getBoundingClientRect();
    const rows = [...host.querySelectorAll(".xterm-rows > div")] as HTMLElement[];
    const cs = getComputedStyle(screen);
    const padTop = parseFloat(cs.paddingTop);
    const padLeft = parseFloat(cs.paddingLeft);
    // the first row a person can see: the first whose bottom is below the screen's top edge
    const viewTop = sr.top + screen.clientTop; // the padding box: inside any border
    const first = rows.find((r) => r.getBoundingClientRect().bottom > viewTop + 0.5);
    const fr = first?.getBoundingClientRect();
    const popup = document.querySelector('[data-testid="terminal-popup"]') as HTMLElement;
    const pr = popup.getBoundingClientRect();
    // a point just right of the sheet, and one just below: what is painted there must be the scrim, not the page behind
    const probe = (x: number, y: number): string => {
      const e = document.elementFromPoint(x, y) as HTMLElement | null;
      return e?.closest('[data-testid="sheet-scrim"], [data-testid="desk-scrim"]')
        ? "scrim"
        : (e?.getAttribute("data-testid") ?? e?.tagName ?? "none");
    };
    const scrim = document.querySelector(
      '[data-testid="sheet-scrim"], [data-testid="desk-scrim"]',
    ) as HTMLElement | null;
    return {
      screenTop: viewTop,
      screenLeft: sr.left,
      screenWidth: sr.width,
      hostLeft: hr.left,
      padTop,
      padLeft,
      rowCount: rows.length,
      firstTop: fr?.top ?? null,
      firstBottom: fr?.bottom ?? null,
      rowH: fr?.height ?? null,
      popupRight: pr.right,
      popupBottom: pr.bottom,
      winW: innerWidth,
      winH: innerHeight,
      right: probe(Math.min(pr.right + 6, innerWidth - 2), pr.top + pr.height / 2),
      scroll: {
        top: screen.scrollTop,
        height: screen.scrollHeight,
        client: screen.clientHeight,
        padB: cs.paddingBottom,
        id: screen.getAttribute("data-testid"),
        kids: screen.children.length,
        overflow: cs.overflowY,
      },
      lastBottom: rows.length ? rows[rows.length - 1]!.getBoundingClientRect().bottom : null,
      scrimBlur: scrim ? getComputedStyle(scrim).backdropFilter : null,
    };
  });
  await shoot(page, DIR, name);
  assert.ok(m.rowCount > 5, `the screen drew its rows ${JSON.stringify(m)}`);
  // 1. the text starts at the sheet's own padding, not a quarter of the way in
  assert.ok(
    m.hostLeft - m.screenLeft <= m.padLeft + 4 /* padding and the border */,
    `text starts ${m.hostLeft - m.screenLeft}px in, the padding is ${m.padLeft}px: ${JSON.stringify(m)}`,
  );
  assert.ok(m.hostLeft - m.screenLeft < m.screenWidth / 10, "and certainly not a tenth of the width in");
  // 2. the first visible row is a whole one: its top is at or below the screen's top edge (it was cut through)
  assert.ok(m.firstTop !== null && m.firstTop >= m.screenTop - 0.75, `the first row is whole: ${JSON.stringify(m)}`);
  // 3. nothing of the chat behind shows past the sheet: the dimmed, blurred scrim is what is there
  assert.equal(m.right, "scrim", `right of the sheet is the scrim, not the page: ${JSON.stringify(m)}`);
  assert.match(String(m.scrimBlur), /blur\(/, "the page behind is blurred");
}

test(
  "the taken-over terminal fills its sheet: text starts at the padding, no row is cut at the top, and nothing of the page shows past the sheet (from the desk and from the chat's pane)",
  { timeout: 300_000 },
  async (t) => {
    const k = await world(t, { tmux: true });
    if (!k) return;
    try {
      const page = k.me.page;
      await page.setViewportSize({ width: 1440, height: 900 });
      await k.computerTab();
      // from the chat's right pane: the person's terminal row opens the sheet over the page
      await page.locator('[data-testid^="row-session-"]').first().click();
      await checkFrame(page, "pane");
      await page.getByTestId("terminal-popup-close").click();
      await page.getByTestId("terminal-popup").waitFor({ state: "detached", timeout: 10_000 });
      // from the desk's terminal room
      await page.getByTestId("browser-picture").click();
      await page.getByTestId("desk").waitFor({ timeout: 15_000 });
      await page.getByTestId("desk-room-term").click();
      await page.getByTestId("desk").getByText("Terminal 1", { exact: true }).click();
      await checkFrame(page, "desk");
      await k.guard.check();
    } finally {
      await k.close();
    }
  },
);
