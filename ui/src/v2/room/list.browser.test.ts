// The chat stands in the middle of the window with the list of threads beside it, and the list can be hidden altogether: by its button or the shortcut, kept for the next time.
// @reads /ui/src/v2/room/room.css
// @reads /ui/src/v2/room/view.ts
// @reads /ui/src/v2/room/room.ts
import test from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";

test.after(closeBrowser);

test("centred with the list, and without it once hidden", async () => {
  const s = await openSurface("room", { id: "web", size: { width: 1440, height: 900 } });
  await s.waitFor(".msg .md");
  const off = () => s.page.evaluate(() => {
    const room = document.querySelector<HTMLElement>(".v2-room .rm")!.getBoundingClientRect();
    const mid = (q: string) => { const b = document.querySelector<HTMLElement>(q)!.getBoundingClientRect(); return Math.round(b.left + b.width / 2 - room.left - room.width / 2); };
    return { talk: mid(".v2-room .rm-conv"), box: mid(".v2-room .rm-foot > :last-child"), list: !!document.querySelector(".v2-room .rm-side"), wide: Math.round(document.querySelector<HTMLElement>(".v2-room .rm-scroll")!.getBoundingClientRect().width - room.width) };
  });
  const shot = (name: string) => (s.page as unknown as { screenshot(o: object): Promise<unknown> }).screenshot({ path: `${process.env.SHOTS ?? "/tmp"}/${name}.png` });
  const centred = (f: { talk: number; box: number }) => assert.ok(Math.abs(f.talk) <= 8 && Math.abs(f.box) <= 8, `off centre: messages ${f.talk}px, box ${f.box}px`);

  const before = await off();
  assert.ok(before.list);
  centred(before);
  await shot("list-shown");

  await s.page.evaluate(() => document.querySelector<HTMLElement>('.v2-room [data-act="list-toggle"]')!.click());
  await s.waitFor(".v2-room .rm:not(.has-side)");
  const hidden = await off();
  assert.equal(hidden.list, false);
  centred(hidden);
  assert.equal(hidden.wide, 0, "a gap is left where the list stood");
  await shot("list-hidden");

  await s.page.evaluate(() => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: String.fromCharCode(92), ctrlKey: true, bubbles: true })); });
  await s.waitFor(".v2-room .rm.has-side");
  assert.deepEqual(s.errors(), []);
  await s.close();
});
