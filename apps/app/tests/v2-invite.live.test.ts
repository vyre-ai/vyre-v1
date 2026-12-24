// A person invited by a 2.0 link lands in 2.0 and stays there, also when they reload the invite page before joining. The old link still lands in the old screens.
// Real daemon, real app export, real Chromium. Needs VYRE_APP_DIST; without it the test says so and skips.
import test from "node:test";
import assert from "node:assert/strict";
import { createCapCaller } from "../../../client/src/gateway/index.ts";
import { routes } from "../../../generated/routes.ts";
import { bootFreshSpace, claimOnEdge, edge } from "./real-app-harness.test.ts";

test("an invite on a /v2 link lands on 2.0, an old invite link on 1.0", { timeout: 240_000 }, async (t) => {
  const dist = process.env["VYRE_APP_DIST"];
  if (!dist) return t.skip("VYRE_APP_DIST is not set");
  const pw = await import("playwright-core");
  const chromium = pw.chromium ?? (pw as unknown as { default: typeof pw }).default.chromium;
  const space = await bootFreshSpace();
  const web = await edge(dist, space.url);
  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  try {
    const owner = await (await browser.newContext()).newPage();
    await owner.goto(claimOnEdge(space.claim, web.origin));
    await owner.getByTestId("claim-name").fill("Olivia Owner");
    await owner.getByTestId("claim-username").fill("olivia");
    await owner.getByTestId("claim-password").fill("correct horse battery 9");
    await owner.getByTestId("claim-confirm").fill("correct horse battery 9");
    await owner.getByTestId("claim-next").click();
    await owner.getByTestId("claim-create").click();
    await owner.waitForFunction(() => !!localStorage.getItem("vyre.session.v1"), null, { timeout: 30_000 });
    const token = await owner.evaluate(
      () => JSON.parse(localStorage.getItem("vyre.session.v1")!).sessions[location.origin].token as string,
    );
    const api = createCapCaller({ baseUrl: web.origin, token: () => token, routes: async () => routes });
    const roles = (await api("access.roles.list", {})) as { roles: Array<{ id: string; name: string }> };
    const role = roles.roles.find((r) => r.name === "Member")!.id;

    for (const [n, prefix, reload] of [
      [1, "/v2", false],
      [2, "/v2", true],
      [3, "", false],
    ] as const) {
      const made = (await api("members.invites.create", { role, idempotencyKey: `inv-${n}` })) as { link: string };
      const link = new URL(made.link);
      const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
      await page.goto(web.origin + prefix + link.pathname + link.hash);
      await page.getByTestId("step-accept").waitFor({ timeout: 30_000 });
      if (reload) {
        await page.reload();
        await page.getByTestId("step-accept").waitFor({ timeout: 30_000 });
      }
      await page.getByTestId("web").click();
      await page.getByTestId("first").fill("New");
      await page.getByTestId("last").fill(`Member${n}`);
      await page.getByTestId("next").click();
      await page.getByTestId("username").fill(`member${n}`);
      await page.getByTestId("password").fill("fixture member password123");
      await page.getByTestId("confirm").fill("fixture member password123");
      await page.getByTestId("next").click();
      await page.getByTestId("next").click();
      const v2 = page.locator("[data-testid=v2-surface], .v2").first();
      const old = page.getByTestId("shell");
      const [landed, other] = prefix ? [v2, old] : [old, v2];
      const where = `${prefix || "old"} link${reload ? " after a reload" : ""}`;
      await landed.waitFor({ timeout: 30_000 }).catch(() => assert.fail(`${where}: landed on ${new URL(page.url()).pathname}`));
      assert.equal(await other.count(), 0, where);
      await page.reload();
      await landed.waitFor({ timeout: 30_000 }).catch(() => assert.fail(`${where}, reloaded: ${new URL(page.url()).pathname}`));
    }
  } finally {
    await browser.close();
    web.close();
    await space.stop();
  }
});
