// The context page of a short and a very long chat, opened from the side panel.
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
  for (const [chat, id] of [["short", "c:th_ctx"], ["long", "c:th_ctxlong"]] as const)
    test(`${chat} chat, ${theme}: the shape, a part that opens and, in a long chat, a fold`, async () => {
      const s = await openSurface("room", { view: "room", id, theme, size: { width: 1440, height: 900 } });
      await s.click('.rm-head [data-act="cmopen"]');
      await s.click('.rm-chat [data-act="work-side"]');
      await s.click('.in-tile[data-id="context"]');
      await s.waitFor(".cx-svg");
      await shot(s.page, `context-${chat}-${theme}-1440`);
      await s.click('.cx-row[data-id="results"]');
      if (chat === "long") await s.click('.cx-point[data-id="6"]');
      await s.waitFor(".cx-in");
      assert.equal(await s.count(".cx-said"), chat === "long" ? 1 : 0);
      await shot(s.page, `context-${chat}-open-${theme}-1440`);
      // pointing at a row lights its layer; a press on a layer opens its row
      await s.page.hover('.v2 .cx-row[data-id="talk"]');
      await shot(s.page, `context-${chat}-point-${theme}-1440`);
      await s.page.click('.v2 .cx-layer[data-id="own"]');
      await s.waitFor('.cx-row[data-id="own"][aria-expanded="true"]');
      assert.deepEqual(s.errors(), []);
      await s.close();
    });
