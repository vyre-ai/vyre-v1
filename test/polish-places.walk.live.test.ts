// The empty places a person meets first (rc.45 polish): Records with no rows (only the tools that can be used), the Vault and Apps with their own icons, Cmd-K with nothing recent (the places that
// exist), and Settings (its list under the pages, the profile's empty boxes, the Your Spaces row). Pictures light and dark, desktop and phone, in shots-evidence/polish-places.
// Needs the production web export (VYRE_APP_DIST) and Chromium; with VYRE_REQUIRE_CHROME=1 (CI) it fails instead of skipping.
import test from "node:test";
import assert from "node:assert/strict";
import { guardCrashes } from "../apps/app/tests/crash-guard.ts";
import { SIZES, bootScreens, browserOrSkip, open, seat, shoot } from "./support/mail-browser.ts";

const OUT = "shots-evidence/polish-places";

test("empty Records, Vault, Apps, a first Cmd-K and Settings look finished", async (t) => {
  const env = await browserOrSkip();
  if (typeof env === "string") {
    t.skip(env);
    return;
  }
  const s = await bootScreens({ kind: "team" }, env);
  try {
    const me = await seat(s, s.world.owner, "Owner");
    const guard = guardCrashes(me.page);
    // Records: no rows, so no Find, Filter, Sort, Group, Colour or Export; Fields and New stay
    await open(me, s, "/records");
    await me.page.getByTestId("records-new").waitFor({ timeout: 20_000 });
    for (const id of ["records-filter", "records-sort", "records-group", "records-colour"])
      assert.equal(await me.page.getByTestId(id).count(), 0, `${id} is not offered on an empty table`);
    await shoot(me.page, OUT, "records-empty");
    // Automations: no stray Home word, no second heading over the empty line
    await open(me, s, "/automations");
    await me.page.getByText("No automations yet", { exact: true }).first().waitFor({ timeout: 20_000 });
    assert.equal(await me.page.getByText("Home", { exact: true }).count(), 0, "no stray Home word");
    assert.match(
      await me.page.getByTestId("al-new").innerText(),
      /New automation/,
      "the plus is a labelled row, not a bare plus",
    );
    await shoot(me.page, OUT, "automations-empty");
    // Privacy and security: the Your Spaces row is spaced
    await open(me, s, "/settings#page=signin");
    await me.page.getByTestId("page-signin").waitFor({ timeout: 20_000 });
    await shoot(me.page, OUT, "settings-privacy");
    // the Vault: a lock, not a folder
    await open(me, s, "/vault");
    await me.page.locator('[data-icon="lock"]').first().waitFor({ timeout: 20_000 });
    await shoot(me.page, OUT, "vault-empty");
    // Apps: the apps icon
    await open(me, s, "/sites");
    await me.page.locator('[data-icon="apps"]').first().waitFor({ timeout: 20_000 });
    await shoot(me.page, OUT, "apps-empty");
    // Cmd-K with nothing recent lists the places that exist
    await open(me, s, "/chat");
    await me.page.keyboard.press("Control+k");
    await me.page.getByText("Places", { exact: true }).first().waitFor({ timeout: 15_000 });
    await shoot(me.page, OUT, "cmdk-places");
    await me.page.keyboard.press("Escape");
    // Settings: the profile's empty boxes say what goes in them
    await open(me, s, "/settings#page=profile");
    await me.page.getByTestId("ctl-profile.pronouns").waitFor({ timeout: 20_000 });
    assert.equal(await me.page.getByTestId("ctl-profile.pronouns").getAttribute("placeholder"), "Add pronouns");
    assert.equal(await me.page.getByTestId("ctl-profile.public_phone").getAttribute("placeholder"), "Add a number");
    await shoot(me.page, OUT, "settings-profile");
    await me.page.setViewportSize(SIZES.phone);
    await open(me, s, "/settings#page=ai");
    await shoot(me.page, OUT, "settings-ai-phone");
    await guard.check("end of the walk");
    assert.deepEqual(me.errors, [], "no page errors");
  } finally {
    await s.close();
  }
});
