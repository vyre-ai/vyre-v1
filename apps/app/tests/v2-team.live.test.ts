// The Team page on a real company, in a real browser: the owner invites, the person joins and works on 2.0, gets another role and is removed. Every press is on the 2.0 Settings page.
// Real daemon, real app export, real Chromium. Needs VYRE_APP_DIST; without it the test says so and skips.
import test from "node:test";
import assert from "node:assert/strict";
import { bootFreshSpace, claimOnEdge, edge } from "./real-app-harness.test.ts";
import type { Page } from "playwright-core";

const shots = process.env["VYRE_SHOTS"];

test("invite, join, change role and remove, all on the 2.0 Team page", { timeout: 300_000 }, async (t) => {
  const dist = process.env["VYRE_APP_DIST"];
  if (!dist) return t.skip("VYRE_APP_DIST is not set");
  const pw = await import("playwright-core");
  const chromium = pw.chromium ?? (pw as unknown as { default: typeof pw }).default.chromium;
  const space = await bootFreshSpace();
  const web = await edge(dist, space.url);
  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  const errors: string[] = [];
  const shot = async (page: Page, name: string): Promise<void> => void (shots && (await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true })));
  try {
    const owner = await (await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" })).newPage();
    owner.on("pageerror", (e) => errors.push(e.message));
    await owner.goto(claimOnEdge(space.claim, web.origin));
    await owner.getByTestId("claim-name").fill("Olivia Owner");
    await owner.getByTestId("claim-username").fill("olivia");
    await owner.getByTestId("claim-password").fill("correct horse battery 9");
    await owner.getByTestId("claim-confirm").fill("correct horse battery 9");
    await owner.getByTestId("claim-next").click();
    await owner.getByTestId("claim-create").click();
    await owner.waitForFunction(() => !!localStorage.getItem("vyre.session.v1"), null, { timeout: 30_000 });

    const team = async (): Promise<void> => {
      await owner.goto(`${web.origin}/v2/settings?view=team`);
      await owner.getByText("Olivia Owner is the Owner.").waitFor({ timeout: 30_000 });
    };
    const panel = owner.locator('[data-panel="members"]');

    await team();
    await shot(owner, "1-team-alone");
    assert.equal(await owner.getByTestId("new-look").count(), 0, "a new company is not told of a new look");
    await panel.getByRole("button", { name: "email or link" }).click();
    await panel.locator('[data-in="tmmail"]').fill("bea@harbor.example");
    await panel.getByRole("button", { name: "Make the invite" }).click();
    const code = panel.locator(".vs-code");
    await code.waitFor({ timeout: 30_000 });
    const link = (await code.textContent())!;
    assert.match(link, /\/v2\/join\//);
    await panel.getByText("bea@harbor.example is invited as Member").waitFor();
    await shot(owner, "2-team-invite-made");

    const bea = await (await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" })).newPage();
    bea.on("pageerror", (e) => errors.push(e.message));
    // the link carries the Space's own address; this test reaches the Space through its web edge, as with the claim link
    await bea.goto(claimOnEdge(link, web.origin));
    await bea.getByTestId("step-accept").waitFor({ timeout: 30_000 });
    await bea.getByTestId("web").click();
    await bea.getByTestId("first").fill("Bea");
    await bea.getByTestId("last").fill("Stone");
    await bea.getByTestId("next").click();
    await bea.getByTestId("username").fill("bea");
    await bea.getByTestId("password").fill("fixture member password123");
    await bea.getByTestId("confirm").fill("fixture member password123");
    await bea.getByTestId("next").click();
    await bea.getByTestId("next").click();
    await bea.locator("[data-testid=v2-surface], .v2").first().waitFor({ timeout: 30_000 });
    // she works: her own Team page reads, and offers her none of the owner's buttons
    await bea.goto(`${web.origin}/v2/settings?view=team`);
    await bea.getByText("Olivia Owner is the Owner.").waitFor({ timeout: 30_000 });
    assert.equal(await bea.getByTestId("new-look").count(), 0, "nor is a new member");
    await bea.getByText("Bea Stone is a Member.").waitFor();
    for (const name of ["email or link", "Remove", "Take back"]) assert.equal(await bea.getByRole("button", { name, exact: true }).count(), 0, name);
    await shot(bea, "3-team-as-member");

    await team();
    await panel.getByText("Bea Stone is a").waitFor();
    assert.equal(await panel.getByText("bea@harbor.example is invited").count(), 0, "a used invite is not open");
    // the page lists the roles too, so "Member" alone is two buttons: this is the one in her own row
    await panel.locator("[data-m^=tmrole-]").getByText("Member", { exact: true }).click();
    await panel.getByRole("menuitem", { name: "Admin" }).click();
    await panel.getByText("Bea Stone is now an Admin.").waitFor({ timeout: 30_000 });
    await shot(owner, "4-team-new-role");
    await bea.reload();
    await bea.getByRole("button", { name: "email or link" }).waitFor({ timeout: 30_000 });

    await panel.getByRole("button", { name: "Remove", exact: true }).click();
    await panel.getByText("Removing Bea Stone ends their access at once.").waitFor();
    await panel.getByRole("button", { name: "Remove Bea Stone" }).waitFor({ timeout: 30_000 });
    await shot(owner, "5-team-removing");
    if (shots) {
      // the same open question, dark and at the two narrow widths, for a person to look at
      await owner.goto(`${web.origin}/v2/settings?view=team&theme=dark`);
      await panel.getByRole("button", { name: "Remove", exact: true }).click();
      await panel.getByRole("button", { name: "Remove Bea Stone" }).waitFor({ timeout: 30_000 });
      for (const width of [1440, 1000, 420]) {
        await owner.setViewportSize({ width, height: 900 });
        await shot(owner, `5-team-removing-dark-${width}`);
      }
      await owner.goto(`${web.origin}/v2/settings?view=team`);
      await panel.getByRole("button", { name: "email or link" }).click();
      await shot(owner, "5-team-inviting-light-420");
      await owner.setViewportSize({ width: 1280, height: 900 });
      await team();
      await panel.getByRole("button", { name: "Remove", exact: true }).click();
    }
    await panel.getByRole("button", { name: "Remove Bea Stone" }).click();
    await panel.getByText("Bea Stone is removed.").waitFor({ timeout: 30_000 });
    assert.equal(await panel.getByText("Bea Stone is an").count(), 0);
    await shot(owner, "6-team-removed");

    // her access is over: the page she had open reads nothing of the company any more
    await bea.reload();
    await bea.waitForTimeout(1500);
    assert.equal(await bea.getByText("Olivia Owner is the Owner.").count(), 0, "a removed person still reads the team");
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    web.close();
    await space.stop();
  }
});
