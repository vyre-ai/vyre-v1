// The second polish sweep (rc.45): the places the first pass covered least, with data in them, so what a person sees on a used Space is looked at: Records (table, board, list), Files, Vault, Console pages,
// Inbox with mail, and the whole phone layout. Pictures light and dark, desktop and phone, in shots-evidence/polish-sweep2. Needs the production web export (VYRE_APP_DIST) and Chromium; with
// VYRE_REQUIRE_CHROME=1 (CI) it fails instead of skipping. It asserts only that each place draws and the page raises no error: the pictures are what is looked at.
import test from "node:test";
import assert from "node:assert/strict";
import { guardCrashes } from "../apps/app/tests/crash-guard.ts";
import { bootScreens, browserOrSkip, shoot } from "./support/mail-browser.ts";
import { OUT, seedUsedSpace, sweepSeat } from "./support/polish-sweep2-world.ts";

test("a used team Space (1 of 5): Records views, Files and Vault draw and look finished", async (t) => {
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
    // Records: the table with rows, then the other views of the same type
    await go("/records", "records-table", "records-new");
    for (const kind of ["Board", "List", "Gallery", "Calendar"]) {
      await me.page
        .getByTestId("records-kind")
        .click()
        .catch(() => undefined);
      const item = me.page.getByRole("menuitem", { name: kind, exact: true });
      if ((await item.count()) === 0) {
        await me.page.keyboard.press("Escape");
        continue;
      }
      await item.first().click();
      await me.page.waitForTimeout(1200);
      if (kind === "List")
        assert.ok(
          (await me.page.locator("body").innerText()).includes("dana@example.test"),
          "a list row shows the values it has (the email), not the type name",
        );
      await shoot(me.page, OUT, `records-${kind.toLowerCase()}`);
      if (kind === "Board") {
        // a board with no lanes yet offers its next step: one press groups by the first field it can run on
        const group = me.page.getByRole("button", { name: /^Group by / });
        assert.equal(await group.count(), 1, "the empty board has a Group by button");
        await group.click();
        await me.page.waitForTimeout(1000);
        assert.equal(await me.page.getByText("Pick a field to group by.").count(), 0, "lanes drawn after the press");
        await shoot(me.page, OUT, "records-board-grouped");
      }
    }
    await go("/files", "files");
    await go("/vault", "vault");
    await guard.check("end of the walk");
    assert.deepEqual(me.errors, [], "no page errors");
  } finally {
    await s.close();
  }
});
