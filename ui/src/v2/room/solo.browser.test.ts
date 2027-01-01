// An agent's own chat as drawn: the time by its name, its name beside +, the talk down by the box, a quiet right edge, and the computer under the box.
// @reads /ui/src/v2/room/room.css /ui/src/v2/composer.css /ui/src/v2/fresh.css /ui/src/v2/tokens.css
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { closeBrowser, openSurface } from "../harness/browser.ts";

test.after(closeBrowser);

const SHOTS = process.env["VYRE_SHOTS"];

/** A picture of the page as it is, only when VYRE_SHOTS names a folder. */
async function shoot(page: object, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  writeFileSync(`${SHOTS}/${name}.png`, await (page as { screenshot(): Promise<Buffer> }).screenshot());
}

for (const theme of ["light", "dark"] as const)
  test(`an agent's own chat in ${theme} stands as drawn`, async () => {
    const s = await openSurface("room", { id: "c:bounce", theme, size: { width: 1440, height: 900 } });
    await s.waitFor(".rm-place");
    await shoot(s.page, `solo-${theme}`);
    const seen = await s.page.evaluate(() => {
      const box = (sel: string) => document.querySelector(sel)!.getBoundingClientRect();
      const sc = document.querySelector("#rm-scroll")!;
      const plus = box('.cx-tools [data-act="attach"]');
      const chip = box(".cx-tools .lead");
      const edge = document.querySelector(".rm-chaps");
      return {
        time: getComputedStyle(document.querySelector(".msg .hd .rm-at")!).opacity,
        near: box(".msg .hd .rm-at").left - box(".msg .hd b").right < 12,
        level: Math.abs(box(".rm-runs span").left - box(".msg .hd b").left) < 2,
        chip: chip.left >= plus.right && chip.left - plus.right < 16 && document.querySelectorAll(".cx-words .lead").length === 0,
        low: sc.scrollHeight > sc.clientHeight || sc.getBoundingClientRect().bottom - box(".rm-conv").bottom < 2,
        edge: edge ? getComputedStyle(edge).opacity : "0",
      };
    });
    assert.deepEqual(seen, { time: "1", near: true, level: true, chip: true, low: true, edge: "0" });
    // talk that is scrolled up fades out at the top; at rest the first message is clear of the fade
    const fade = await s.page.evaluate(() => {
      const sc = document.querySelector<HTMLElement>("#rm-scroll")!;
      const f = getComputedStyle(sc, "::before");
      sc.scrollTop = 0;
      const first = document.querySelector(".rm-conv > *")!.getBoundingClientRect().top - sc.getBoundingClientRect().top;
      return { kind: f.position, paints: f.backgroundImage.includes("gradient"), press: f.pointerEvents, clear: first >= 10 };
    });
    assert.deepEqual(fade, { kind: "sticky", paints: true, press: "none", clear: true });
    await s.click(".rm-place");
    await s.waitFor(".rm-pop.runs .opt");
    await shoot(s.page, `solo-${theme}-runs`);
    const pop = await s.page.evaluate(() => {
      const r = document.querySelector(".rm-pop.runs")!.getBoundingClientRect();
      const on = document.elementFromPoint(r.left + r.width / 2, r.top + 20);
      return r.top >= 0 && !!on?.closest(".rm-pop.runs");
    });
    assert.equal(pop, true, "the menu is whole and in front");
    assert.deepEqual(s.errors(), []);
    await s.close();
  });
