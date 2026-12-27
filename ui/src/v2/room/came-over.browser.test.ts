// The line Imported on a project's page, in the browser: by keyboard, with a long name, wide and narrow.
// @reads /ui/src/v2/room/room.css
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { closeBrowser, openSurface } from "../harness/browser.ts";

test.after(closeBrowser);

const SHOTS = process.env["VYRE_SHOTS"];
const shot = async (page: unknown, name: string): Promise<void> => {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  writeFileSync(`${SHOTS}/${name}.png`, await (page as { screenshot(): Promise<Buffer> }).screenshot());
};

for (const theme of ["light", "dark"] as const)
  test(`the side list opens Imported by keyboard and nothing runs out of it, in ${theme}`, async () => {
    const s = await openSurface("room", { id: "web", theme, size: { width: 1440, height: 900 } });
    await s.waitFor("#rm-side-came");
    await shot(s.page, `side-closed-${theme}`);
    await s.press("#rm-side-came", "Enter");
    await s.waitFor('.rm-side [data-act="go-on"]');
    assert.equal(await s.count('.rm-side [data-act="go-on"]'), 3);
    const got = await s.page.evaluate(() => {
      const side = document.querySelector(".rm-side")!;
      return { wide: side.scrollWidth - side.clientWidth, focus: document.activeElement?.id };
    });
    assert.deepEqual(got, { wide: 0, focus: "rm-side-came" });
    await shot(s.page, `side-open-${theme}`);
    assert.deepEqual(s.errors(), []);
    await s.close();
  });

for (const theme of ["light", "dark"] as const)
  test(`narrow, Imported is in the list behind the name, in ${theme}`, async () => {
    const s = await openSurface("room", { id: "web", theme, size: { width: 420, height: 860 } });
    await s.click('[data-act="menu"]');
    await s.click('.rm-menu [data-act="came-over"]');
    await s.waitFor('.rm-menu [data-act="go-on"]');
    const wide = await s.page.evaluate(() => {
      const list = document.querySelector(".rm-list")!;
      return list.scrollWidth - list.clientWidth;
    });
    assert.equal(wide, 0);
    await shot(s.page, `menu-open-${theme}`);
    assert.deepEqual(s.errors(), []);
    await s.close();
  });
