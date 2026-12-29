// Where a tile of Home stands on the screen: its picture reaches both sides of the tile, so every line keeps the words' edge, and no half word is shown.
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { closeBrowser, openSurface } from "../harness/browser.ts";
import { picture } from "./tile.ts";
import type { Project } from "./types.ts";

after(closeBrowser);

for (const width of [1440, 1000, 420]) {
  test(`at ${width} a tile draws from its own edges and cuts no small words`, async () => {
    const s = await openSurface("shell", { now: "2026-12-26T11:00:00Z", size: { width, height: 900 } });
    try {
      await s.waitFor(".x7-tile .x7-pic");
      await s.page.waitForTimeout(300);
      const seen = await s.page.evaluate(() => Array.from(document.querySelectorAll<HTMLElement>(".x7-tile")).map((tile) => {
        const t = tile.getBoundingClientRect();
        const p = tile.querySelector<HTMLElement>(".x7-pic")!.getBoundingClientRect();
        const line = tile.querySelector<HTMLElement>(".x7-c2n>span");
        return { left: Math.round(p.left - t.left), right: Math.round(t.right - p.right), cut: !!line && !line.hidden && line.scrollWidth > line.clientWidth ? line.textContent : "" };
      }));
      assert.ok(seen.length, "Home has tiles");
      for (const tile of seen) assert.deepEqual(tile, { left: 0, right: 0, cut: "" });
    } finally {
      await s.close();
    }
  });
}

for (const width of [1440, 1000, 420]) {
  test(`at ${width} a seven digit figure keeps every digit and the word on the right stays inside the tile`, async () => {
    const s = await openSurface("shell", { now: "2026-12-26T11:00:00Z", size: { width: width === 1440 ? 700 : width + 40, height: 900 } });
    try {
      await s.waitFor(".x7-tile .x7-pic");
      await s.page.evaluate(() => {
        const row = document.querySelector(".x7-tile .x7-c2n")!;
        row.querySelector("b")!.textContent = "1,003,450";
        row.querySelector("i.tr")!.textContent = "Needs you";
      });
      /* a change of width draws the tiles again, as turning a phone does */
      await (s.page as unknown as { setViewportSize(v: { width: number; height: number }): Promise<void> }).setViewportSize({ width, height: 900 });
      await s.page.waitForTimeout(300);
      const seen = await s.page.evaluate(() => Array.from(document.querySelectorAll<HTMLElement>(".x7-tile .x7-c2n")).map((row) => {
        const edge = row.getBoundingClientRect().right;
        const b = row.querySelector<HTMLElement>("b")!;
        return { figure: b.textContent, over: Math.max(0, Math.round(row.querySelector<HTMLElement>("i.tr")!.getBoundingClientRect().right - edge)), size: parseFloat(getComputedStyle(b).fontSize) };
      }));
      assert.deepEqual([seen[0]!.figure, seen[0]!.over], ["1,003,450", 0]);
      assert.ok(seen[0]!.size >= 20 && seen[0]!.size <= 38, "readable");
      for (const other of seen.slice(1)) assert.equal(other.over, 0);
    } finally {
      await s.close();
    }
  });
}

for (const height of [900, 1000, 760]) {
  test(`in a window ${height} high no row of tiles is cut, and the last talks start right under the last whole row`, async () => {
    const s = await openSurface("shell", { now: "2026-12-26T11:00:00Z", size: { width: 1440, height } });
    try {
      await s.waitFor(".x7-tile .x7-pic");
      await s.waitFor(".x7-go button");
      /* enough projects for more rows than any window has */
      await s.page.evaluate(() => {
        const grid = document.querySelector(".x7-wgrid")!;
        const one = grid.querySelector(".x7-wg.p")!;
        for (let i = 0; i < 15; i++) grid.append(one.cloneNode(true));
      });
      await (s.page as unknown as { setViewportSize(v: { width: number; height: number }): Promise<void> }).setViewportSize({ width: 1440, height: height + 1 });
      /* the last talks load after the tiles and take room from the floor: wait for the row to be whole, then measure */
      await s.page.waitForFunction(() => {
        const end = document.querySelector(".sg-floor")!.getBoundingClientRect().bottom;
        return !Array.from(document.querySelectorAll(".x7-screen:first-child .x7-wg.p")).some((e) => e.getBoundingClientRect().top < end && e.getBoundingClientRect().bottom > end);
      }, undefined, { timeout: 8000 }).catch((e: Error) => console.log("still a cut row:", e.message));
      const seen = await s.page.evaluate(() => {
        const end = document.querySelector(".sg-floor")!.getBoundingClientRect().bottom;
        const rows = Array.from(document.querySelectorAll(".x7-screen:first-child .x7-wg.p")).map((e) => e.getBoundingClientRect());
        const whole = rows.filter((r) => r.bottom <= end).map((r) => r.bottom);
        return { cut: rows.filter((r) => r.top < end && r.bottom > end).length, whole: whole.length, gap: document.querySelector(".x7-go")!.getBoundingClientRect().top - Math.max(...whole) };
      });
      assert.equal(seen.cut, 0);
      assert.ok(seen.whole >= 3, "at least one row");
      assert.ok(seen.gap >= 0 && seen.gap <= 40, `the list starts ${seen.gap}px under the row`);
    } finally {
      await s.close();
    }
  });
}

const long = "Agency-level access to Amicus Pro established and checked soon"; // 62 letters
const walking: Project = { id: "long", name: "A goal", status: "running", line: "", team: [], to: Date.parse("2028-09-28T12:00:00Z"), stops: { done: 0, total: 7, what: "stages", now: long } };

for (const width of [1440, 1000, 420]) {
  test(`at ${width} a long stage ends in dots, and the date stands whole beside it inside the tile`, async () => {
    const s = await openSurface("shell", { now: "2026-12-26T11:00:00Z", size: { width, height: 900 } });
    try {
      await s.waitFor(".x7-tile .x7-pic");
      await s.page.waitForTimeout(300);
      const wide = await s.page.evaluate(() => document.querySelector<HTMLElement>(".x7-tile")!.clientWidth);
      await s.page.evaluate(`document.querySelector(".x7-tile .x7-pic").innerHTML = ${JSON.stringify(picture(walking, wide, width > 620 ? 24 : 20))}`);
      const seen = await s.page.evaluate(() => {
        const tile = document.querySelector<HTMLElement>(".x7-tile")!;
        const t = tile.getBoundingClientRect();
        const edge = parseFloat(getComputedStyle(tile).getPropertyValue("--e"));
        const [a, b] = Array.from(tile.querySelectorAll<HTMLElement>(".x7-pic small"));
        b!.textContent = "by 28 September 2028"; // the longest a date could be written
        const l = a!.getBoundingClientRect();
        const r = b!.getBoundingClientRect();
        return {
          apart: r.left - l.right >= 8,
          inside: l.left >= t.left + edge - 1 && r.right <= t.right - edge + 1,
          clear: t.bottom - Math.max(l.bottom, r.bottom) >= 7,
          dots: getComputedStyle(a!).textOverflow === "ellipsis" && a!.scrollWidth > a!.clientWidth,
          date: b!.scrollWidth <= b!.clientWidth && /2028/.test(b!.textContent ?? ""),
          oneLine: l.height < 20 && r.height < 20,
        };
      });
      assert.deepEqual(seen, { apart: true, inside: true, clear: true, dots: true, date: true, oneLine: true });
    } finally {
      await s.close();
    }
  });
}

test("the shadow of a tile under the mouse is whole, with no straight edge", async () => {
  const s = await openSurface("shell", { now: "2026-12-26T11:00:00Z", size: { width: 1440, height: 900 } });
  try {
    await s.waitFor(".x7-tile .x7-pic");
    /* one project: the row is only as tall as its one tile */
    await s.page.evaluate(() => document.querySelectorAll(".x7-screen:not(:first-child), .x7-wgrid > :not(:first-child)").forEach((e) => e.remove()));
    await (s.page as unknown as { hover(sel: string): Promise<void> }).hover(".x7-tile");
    await s.page.waitForTimeout(500);
    const room = await s.page.evaluate(() => {
      const tile = document.querySelector<HTMLElement>(".x7-tile")!;
      const [, y, blur] = getComputedStyle(tile).boxShadow.match(/0px (\d+)px (\d+)px/)!.map(Number);
      const clip = tile.closest<HTMLElement>(".x7-screens")!.getBoundingClientRect();
      return { below: Math.round(clip.bottom - tile.getBoundingClientRect().bottom), needs: y! + blur! };
    });
    assert.ok(room.below >= room.needs, `the shadow reaches ${room.needs}px below the tile, the row shows ${room.below}px`);
  } finally {
    await s.close();
  }
});
