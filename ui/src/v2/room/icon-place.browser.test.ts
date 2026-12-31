// A person can always reach a project's icon in a window: it stands clear of the pill that names the project, and its grid stays on screen.
// @reads /ui/src/v2/room/room.css
// @reads /ui/src/v2/shell/shell.css
import test from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";
import { MARK_PATHS } from "../../ProjectMark/paths.ts";

test.after(closeBrowser);

const SHOTS = process.env["SHOTS"];
type Surface = Awaited<ReturnType<typeof openSurface>>;

async function projectWindow(width: number, theme: "light" | "dark", icon = true): Promise<Surface> {
  const s = await openSurface("shell", { now: "2026-12-17T09:00:00Z", size: { width, height: 800 }, theme });
  await s.click('[data-act="search"]');
  await s.page.fill(".x7-palq", "New site");
  await s.page.waitForFunction((() => (document.querySelector(".pal-r")?.textContent ?? "").includes("New site")) as () => unknown);
  await s.page.press(".x7-palq", "Enter");
  if (!icon) {
    await s.waitFor(".x7-roomv .x7-capslot > *");
    return s;
  }
  await s.waitFor(".x7-roomv .rm-picon");
  // the search box has closed and nothing lies over the window
  await s.page.waitForFunction((() => {
    const i = document.querySelector(".x7-roomv .rm-picon")?.getBoundingClientRect();
    return !!i && !!document.elementFromPoint(i.left + i.width / 2, i.top + i.height / 2)?.closest(".rm-picon");
  }) as () => unknown);
  return s;
}

/** Where things stand, and whether a press at the icon's middle reaches it. */
const places = (s: Surface) =>
  s.page.evaluate(() => {
    const icon = document.querySelector(".x7-roomv .rm-picon")!;
    const i = icon.getBoundingClientRect();
    const pill = icon.closest(".x7-roomv")!.querySelector(".x7-capslot > *")!.getBoundingClientRect();
    const grid = document.querySelector(".x7-roomv .rm-marks")?.getBoundingClientRect();
    return {
      width: i.width,
      reached: icon.contains(document.elementFromPoint(i.left + i.width / 2, i.top + i.height / 2)),
      clear: i.right <= pill.left || i.bottom <= pill.top || i.top >= pill.bottom,
      grid: grid ? grid.left >= 0 && grid.right <= window.innerWidth && grid.bottom <= window.innerHeight && grid.height > 100 : null,
    };
  });

for (const theme of ["light", "dark"] as const)
  for (const width of [1440, 800])
    test(`the icon and its grid at ${width}px in ${theme}`, async () => {
      const s = await projectWindow(width, theme);
      const at = await places(s);
      assert.ok(at.width > 0, "drawn");
      assert.deepEqual([at.reached, at.clear], [true, true], JSON.stringify(at));
      if (SHOTS) await s.page.screenshot({ path: `${SHOTS}/icon-${width}-${theme}.png` });
      await s.click(".x7-roomv button.rm-picon");
      await s.waitFor(".x7-roomv .rm-marks");
      assert.equal((await places(s)).grid, true);
      if (SHOTS) await s.page.screenshot({ path: `${SHOTS}/picker-${width}-${theme}.png` });
      await s.click('.rm-marks [data-id="rocket"]');
      await s.page.waitForFunction((() => !document.querySelector(".rm-marks")) as () => unknown);
      assert.equal(await s.page.evaluate(() => document.querySelector(".x7-roomv .rm-picon path")?.getAttribute("d")), MARK_PATHS.rocket[0]);
      assert.deepEqual(s.errors(), []);
      await s.close();
    });

// a narrow chat on its own, as a page at phone width draws the room
for (const theme of ["light", "dark"] as const)
  test(`the icon and its grid in a 390px room in ${theme}`, async () => {
    const s = await openSurface("room", { id: "web", size: { width: 390, height: 760 }, theme });
    await s.waitFor(".rm-picon");
    if (SHOTS) await s.page.screenshot({ path: `${SHOTS}/room-icon-390-${theme}.png` });
    await s.click("button.rm-picon");
    await s.waitFor(".rm-marks");
    const box = await s.page.evaluate(() => {
      const r = document.querySelector(".rm-marks")!.getBoundingClientRect();
      return { left: r.left, right: r.right };
    });
    assert.ok(box.left >= 0 && box.right <= 390, JSON.stringify(box));
    if (SHOTS) await s.page.screenshot({ path: `${SHOTS}/room-picker-390-${theme}.png` });
    assert.deepEqual(s.errors(), []);
    await s.close();
  });

test("in a narrow window the icon steps aside and the project's name starts where it stood", async () => {
  const s = await projectWindow(560, "light", false);
  const at = await s.page.evaluate(() => {
    const room = document.querySelector(".x7-roomv")!;
    return {
      icon: room.querySelector(".rm-picon")!.getBoundingClientRect().width,
      indent: getComputedStyle(room.querySelector(".x7-capslot")!).marginLeft,
    };
  });
  assert.deepEqual(at, { icon: 0, indent: "0px" });
  if (SHOTS) await s.page.screenshot({ path: `${SHOTS}/icon-560-light.png` });
});
