// The second polish sweep (rc.45): the places the first pass covered least, with data in them, so what a person sees on a used Space is looked at: Records (table, board, list), Files, Vault, Console pages,
// Inbox with mail, and the whole phone layout. Pictures light and dark, desktop and phone, in shots-evidence/polish-sweep2. Needs the production web export (VYRE_APP_DIST) and Chromium; with
// VYRE_REQUIRE_CHROME=1 (CI) it fails instead of skipping. It asserts only that each place draws and the page raises no error: the pictures are what is looked at.
import test from "node:test";
import assert from "node:assert/strict";
import { guardCrashes } from "../apps/app/tests/crash-guard.ts";
import { bootScreens, browserOrSkip, shoot } from "./support/mail-browser.ts";
import { OUT, seedUsedSpace, sweepSeat } from "./support/polish-sweep2-world.ts";

test("a used team Space (3 of 9): every Console page draws and looks finished", async (t) => {
  const env = await browserOrSkip();
  if (typeof env === "string") {
    t.skip(env);
    return;
  }
  const s = await bootScreens({ kind: "team" }, env);
  try {
    const w = await seedUsedSpace(s);
    const { me, go } = await sweepSeat(s, w);
    const guard = guardCrashes(me.page);
    await go("/console", "console-home", "console");
    for (const page of ["People", "Agents", "AI", "Data", "Messaging", "Apps", "Computers", "Security", "Space"]) {
      await me.page.getByTestId("place-sidebar").getByText(page, { exact: true }).first().click();
      await me.page.waitForTimeout(1200);
      if (page === "Space")
        assert.equal(
          await me.page.getByTestId("infra-space-legal").getAttribute("placeholder"),
          "Add your legal name",
          "an empty box says what goes in it",
        );
      if (page === "AI") {
        // the card above the Space's AI accounts has the space every Section has: the Add account button does not touch it
        const card = await me.page.getByTestId("ai-own-card").boundingBox();
        const head = await me.page.getByTestId("section-The Space's AI accounts").boundingBox();
        assert.ok(
          card && head && head.y - (card.y + card.height) >= 16,
          `a gap above the Space's AI accounts: ${JSON.stringify([card, head])}`,
        );
      }
      if (page === "Messaging" || page === "Security" || page === "Apps") {
        // the sub-tabs sit close under the page's tabs, not under a blank band
        const tabs = await me.page.getByTestId("console-tabs").boundingBox();
        const views = await me.page.getByTestId("console-views").boundingBox();
        assert.ok(
          tabs && views && views.y - (tabs.y + tabs.height) <= 30,
          `sub-tabs close under the tabs: ${JSON.stringify([tabs, views])}`,
        );
      }
      await shoot(me.page, OUT, `console-${page.toLowerCase()}`);
    }
    await guard.check("end of the walk");
    assert.deepEqual(me.errors, [], "no page errors");
  } finally {
    await s.close();
  }
});
