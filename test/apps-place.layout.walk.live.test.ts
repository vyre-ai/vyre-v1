// The Apps place in the real app (rc.45 polish): it is laid out as every other place is: its groups are drawn in the shell's one sidebar column (title, search, collapse from the shell),
// its tab strip sits beside that column, and its main view is only the selected group's list. Pictures light and dark, desktop and phone, in shots-evidence/apps-place-layout.
// Needs the production web export (VYRE_APP_DIST) and Chromium; with VYRE_REQUIRE_CHROME=1 (CI) it fails instead of skipping.
import test from "node:test";
import assert from "node:assert/strict";
import { guardCrashes } from "../apps/app/tests/crash-guard.ts";
import { SIZES, bootScreens, browserOrSkip, open, seat, shoot } from "./support/mail-browser.ts";

const OUT = "shots-evidence/apps-place-layout";

test("Apps in a team Space: the groups sit in the shell's sidebar column, the search is the column's, the main view is the list", async (t) => {
  const env = await browserOrSkip();
  if (typeof env === "string") {
    t.skip(env);
    return;
  }
  const s = await bootScreens({ kind: "team" }, env);
  try {
    const me = await seat(s, s.world.owner, "Owner");
    const guard = guardCrashes(me.page);
    await open(me, s, "/sites");
    await me.page.getByTestId("apps-main").waitFor({ timeout: 20_000 });
    // the groups are inside the shell's column, not a column of the place
    const inColumn = await me.page.locator('[data-testid="place-sidebar"] [data-testid="apps-sidebar"]').count();
    assert.equal(inColumn, 1, "the Apps groups are drawn in the shell's sidebar column");
    assert.equal(
      await me.page.getByTestId("apps-search").count(),
      0,
      "no second search: the column's own search is the one",
    );
    assert.ok(await me.page.getByTestId("sidebar-search-input").isVisible(), "the shell's search is there");
    await shoot(me.page, OUT, "sites-empty");
    // a group opens in the main view; the search of the column filters it
    await me.page.getByTestId("apps-head-forms").click();
    await me.page.getByTestId("apps-title").waitFor({ timeout: 10_000 });
    assert.equal((await me.page.getByTestId("apps-title").innerText()).trim(), "Forms");
    await me.page.getByTestId("sidebar-search-input").fill("zzz");
    await me.page.getByText("Nothing matches zzz").waitFor({ timeout: 10_000 });
    await me.page.getByTestId("sidebar-search-input").fill("");
    await shoot(me.page, OUT, "forms-empty");
    // the phone keeps its own two screens: the groups, then a list on top
    await me.page.setViewportSize(SIZES.phone);
    await open(me, s, "/sites");
    await shoot(me.page, OUT, "phone");
    await guard.check("end of the walk");
    assert.deepEqual(me.errors, [], "no page errors");
  } finally {
    await s.close();
  }
});
