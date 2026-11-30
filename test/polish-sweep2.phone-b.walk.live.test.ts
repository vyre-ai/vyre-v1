// The second polish sweep (rc.45): the places the first pass covered least, with data in them, so what a person sees on a used Space is looked at: Records (table, board, list), Files, Vault, Console pages,
// Inbox with mail, and the whole phone layout. Pictures light and dark, desktop and phone, in shots-evidence/polish-sweep2. Needs the production web export (VYRE_APP_DIST) and Chromium; with
// VYRE_REQUIRE_CHROME=1 (CI) it fails instead of skipping. It asserts only that each place draws and the page raises no error: the pictures are what is looked at.
import test from "node:test";
import assert from "node:assert/strict";
import { guardCrashes } from "../apps/app/tests/crash-guard.ts";
import { SIZES, bootScreens, browserOrSkip, open, shoot } from "./support/mail-browser.ts";
import { OUT, seedUsedSpace, sweepSeat } from "./support/polish-sweep2-world.ts";

test("a used team Space (5 of 5): the phone layout draws, Apps to Settings and look finished", async (t) => {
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
    // the phone layout: every tab and the places reached from You
    await me.page.setViewportSize(SIZES.phone);
    for (const [name, route] of [
      ["apps", "/sites"],
      ["automations", "/automations"],
      ["console", "/console"],
      ["settings", "/settings"],
    ] as const)
      await go(route, `phone-${name}`);
    await open(me, s, "/automations");
    await me.page.getByTestId("al-new").waitFor({ timeout: 20_000 });
    assert.match(
      await me.page.getByTestId("al-new").innerText(),
      /New automation/,
      "the phone can make the first automation",
    );
    await open(me, s, "/records");
    await me.page.waitForTimeout(1200);
    assert.ok(
      (await me.page.locator("body").innerText()).includes("example.test"),
      "the phone Records list shows the email under a contact",
    );
    await guard.check("end of the walk");
    assert.deepEqual(me.errors, [], "no page errors");
  } finally {
    await s.close();
  }
});
