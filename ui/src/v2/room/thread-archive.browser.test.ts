// Putting a thread away from a project list, finding it again, and folding the list.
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
const said = async (s: { calls(): Promise<unknown> }, what: string): Promise<boolean> => JSON.stringify(await s.calls()).includes(`"${what}"`);

for (const theme of ["light", "dark"] as const) {
  test(`side list, ${theme}: a thread is archived, listed under Archived, brought back, and the list folds`, async () => {
    const s = await openSurface("room", { id: "web", theme, size: { width: 1440, height: 900 } });
    await s.waitFor(".rm-side .rm-srow");
    const rows = await s.count(".rm-side .rm-srow");
    await s.page.hover(".v2 .rm-side .rm-sw");
    await shot(s.page, `threads-side-hover-${theme}-1440`);
    await s.click(".rm-side .rm-sw .rm-arch");
    await s.waitFor(".rm-side .rm-archfold");
    assert.equal(await s.count(".rm-side .rm-srow"), rows - 1);
    assert.equal(await s.text(".rm-side .rm-archfold"), "Archived, 1");
    assert.ok(await said(s, "chatmenu.archive"));
    await s.page.mouse.move(700, 4);
    await shot(s.page, `threads-side-archived-closed-${theme}-1440`);
    await s.click(".rm-side .rm-archfold");
    await s.waitFor(".rm-side .rm-gone");
    await shot(s.page, `threads-side-archived-${theme}-1440`);
    await s.click(".rm-side .rm-gone .rm-back");
    assert.equal(await s.count(".rm-side .rm-srow"), rows);
    assert.equal(await s.count(".rm-side .rm-archfold"), 0);
    assert.ok(await said(s, "chatmenu.unarchive"));
    await s.click("#rm-side-threads");
    await s.page.mouse.move(700, 4);
    assert.ok((await s.count(".rm-side .rm-srow")) < rows);
    assert.match(await s.text("#rm-side-threads"), /^Threads, \d+$/);
    await shot(s.page, `threads-side-folded-${theme}-1440`);
    assert.deepEqual(s.errors(), []);
    await s.close();
  });

  test(`side list, ${theme}: folded, a thread that needs you still shows`, async () => {
    const s = await openSurface("room", { id: "calls", theme, size: { width: 1440, height: 900 } });
    await s.waitFor(".rm-side .rm-srow");
    await s.click("#rm-side-threads");
    await s.page.mouse.move(700, 4);
    assert.ok((await s.count(".rm-side .rm-srow")) > 0);
    assert.match(await s.text("#rm-side-threads"), /^Threads, \d+$/);
    await shot(s.page, `threads-side-folded-waiting-${theme}-1440`);
    assert.deepEqual(s.errors(), []);
    await s.close();
  });

  test(`narrow list, ${theme}: a thread is archived and undone from the list behind the name`, async () => {
    const s = await openSurface("room", { id: "web", theme, size: { width: 420, height: 860 } });
    await s.click('[data-act="menu"]');
    await s.waitFor(".rm-menu .rm-trow");
    const rows = await s.count(".rm-menu .rm-trow");
    await s.page.hover(".v2 .rm-menu .rm-trow:has(.rm-arch)");
    await s.click(".rm-menu .rm-trow .rm-arch");
    await s.waitFor(".rm-menu .rm-undone");
    assert.equal(await s.count(".rm-menu .rm-trow"), rows - 1);
    await shot(s.page, `threads-narrow-archived-${theme}-420`);
    await s.click(".rm-menu .rm-undone");
    assert.equal(await s.count(".rm-menu .rm-trow"), rows);
    assert.deepEqual(s.errors(), []);
    await s.close();
  });
}
