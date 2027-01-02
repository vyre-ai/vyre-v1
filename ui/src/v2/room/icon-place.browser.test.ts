// Who leads a project changes its icon from the chat's three dots: the grid opens under them and stays on screen, wide and narrow.
// @reads /ui/src/v2/room/room.css
// @reads /ui/src/v2/shell/shell.css
import test from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";

test.after(closeBrowser);

const SHOTS = process.env["VYRE_SHOTS"];
type Shots = { screenshot(o: { path: string }): Promise<unknown> };
type Surface = Awaited<ReturnType<typeof openSurface>>;

async function projectWindow(width: number, theme: "light" | "dark"): Promise<Surface> {
  const s = await openSurface("shell", { now: "2026-12-17T09:00:00Z", size: { width, height: 800 }, theme });
  await s.click('[data-act="search"]');
  await s.page.fill(".x7-palq", "New site");
  await s.page.waitForFunction((() => (document.querySelector(".pal-r")?.textContent ?? "").includes("New site")) as () => unknown);
  await s.page.press(".x7-palq", "Enter");
  await s.waitFor(".x7-roomv .x7-capslot > *");
  // the search box has closed and nothing lies over the window
  await s.page.waitForFunction((() => {
    const i = document.querySelector(".x7-roomv .rm-dots .ib")?.getBoundingClientRect();
    return !!i && !!document.elementFromPoint(i.left + i.width / 2, i.top + i.height / 2)?.closest(".rm-dots");
  }) as () => unknown);
  return s;
}

/** Opens the grid as a person does and takes another icon. */
async function change(s: Surface, name: string): Promise<void> {
  await s.click(".rm-dots .ib");
  await s.waitFor('.rm-chat [data-kind="mark"]');
  if (SHOTS) await (s.page as unknown as Shots).screenshot({ path: `${SHOTS}/dots-${name}.png` });
  await s.click('.rm-chat [data-kind="mark"]');
  await s.waitFor(".rm-marks");
  const at = await s.page.evaluate(() => {
    const grid = document.querySelector(".rm-marks")!;
    const g = grid.getBoundingClientRect();
    const last = grid.lastElementChild!.getBoundingClientRect();
    return {
      inside: g.left >= 0 && g.right <= window.innerWidth && g.bottom <= window.innerHeight && g.height > 100,
      reached: grid.contains(document.elementFromPoint(last.left + last.width / 2, last.top + last.height / 2)),
      menus: document.querySelectorAll(".rm-chat").length,
      focused: grid.contains(document.activeElement),
    };
  });
  assert.deepEqual(at, { inside: true, reached: true, menus: 0, focused: true });
  if (SHOTS) await (s.page as unknown as Shots).screenshot({ path: `${SHOTS}/icons-${name}.png` });
  await s.click('.rm-marks [data-id="rocket"]');
  await s.page.waitForFunction((() => !document.querySelector(".rm-marks")) as () => unknown);
  assert.deepEqual(s.errors(), []);
}

for (const theme of ["light", "dark"] as const)
  for (const width of [1440, 800, 560])
    test(`Change icon in a ${width}px window in ${theme}`, async () => {
      const s = await projectWindow(width, theme);
      await change(s, `${width}-${theme}`);
      await s.close();
    });

// a narrow chat on its own, as a page at phone width draws the room
test("Change icon in a 390px room", async () => {
  const s = await openSurface("room", { id: "web", size: { width: 390, height: 760 }, theme: "light" });
  await s.waitFor(".rm-dots .ib");
  await change(s, "room-390-light");
  await s.close();
});

for (const theme of ["light", "dark"] as const)
  test(`the list of threads in a narrow window in ${theme}: name, state, faces, time on one line`, async () => {
    const s = await projectWindow(560, theme);
    await s.click(".x7-roomv .rm-tlist");
    await s.waitFor(".rm-menu .rm-trow");
    if (SHOTS) await (s.page as unknown as Shots).screenshot({ path: `${SHOTS}/threads-560-${theme}.png` });
    const at = await s.page.evaluate(() => {
      const row = Array.from(document.querySelectorAll(".rm-menu .rm-trow")).find((r) => r.textContent?.includes("Contact form"))!;
      const box = (q: string) => row.querySelector(q)!.getBoundingClientRect();
      const [name, state, faces, time] = [box("b"), box(".st"), box(".faces"), box(".mv")];
      const list = document.querySelector(".x7-roomv .rm-tlist")!.getBoundingClientRect();
      const pill = document.querySelector(".x7-roomv .x7-capslot")!.getBoundingClientRect();
      return {
        order: name.right <= state.left && state.right <= faces.left && faces.right <= time.left,
        line: [state, faces, time].every((b) => Math.abs(b.top + b.height / 2 - (name.top + name.height / 2)) < 3),
        edge: Math.round(row.getBoundingClientRect().right - time.right),
        clear: list.right <= pill.left + 0.5,
      };
    });
    assert.deepEqual(at, { order: true, line: true, edge: 10, clear: true });
    await s.close();
  });
