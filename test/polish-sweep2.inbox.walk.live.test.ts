// The second polish sweep (rc.45): the places the first pass covered least, with data in them, so what a person sees on a used Space is looked at: Records (table, board, list), Files, Vault, Console pages,
// Inbox with mail, and the whole phone layout. Pictures light and dark, desktop and phone, in shots-evidence/polish-sweep2. Needs the production web export (VYRE_APP_DIST) and Chromium; with
// VYRE_REQUIRE_CHROME=1 (CI) it fails instead of skipping. It asserts only that each place draws and the page raises no error: the pictures are what is looked at.
import test from "node:test";
import assert from "node:assert/strict";
import { guardCrashes } from "../apps/app/tests/crash-guard.ts";
import { bootScreens, browserOrSkip, open, shoot } from "./support/mail-browser.ts";
import { OUT, seedUsedSpace, sweepSeat } from "./support/polish-sweep2-world.ts";

test("a used team Space (3 of 5): Inbox draws and look finished", async (t) => {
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
    await go("/mail", "inbox");
    if ((await me.page.getByTestId("connect-gmail").count()) > 0) {
      await me.page.getByTestId("connect-gmail").first().click();
      await me.page.getByTestId("connect-mailbox").waitFor({ timeout: 15_000 });
      assert.ok(await me.page.getByTestId("connect-google-chosen").count(), "the chosen provider has the dot");
      await shoot(me.page, OUT, "inbox-connect-sheet");
      await me.page.keyboard.press("Escape");
    }
    await guard.check("end of the walk");
    assert.deepEqual(me.errors, [], "no page errors");
  } finally {
    await s.close();
  }
});
