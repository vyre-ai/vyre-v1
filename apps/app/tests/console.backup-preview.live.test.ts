import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { bootFreshSpace, claimOnEdge, edgeOld, dismissOnboarding } from "./real-app-harness.test.ts";
import { openConsolePage } from "./console-nav.ts";
import { guardCrashes } from "./crash-guard.ts";
test("production restore preview binds the latest selection and clears an earlier confirmation on failure", async (t) => {
  const dist = process.env.VYRE_APP_DIST;
  if (!dist) {
    t.skip("VYRE_APP_DIST required");
    return;
  }
  const { chromium } = await import("playwright-core");
  const space = await bootFreshSpace(),
    web = await edgeOld(dist, space.url),
    browser = await chromium.launch({
      executablePath: process.env.CHROME_BIN || chromium.executablePath(),
      args: ["--no-sandbox"],
    }),
    context = await browser.newContext({ viewport: { width: 1360, height: 960 } }),
    page = await context.newPage();
  const guard = guardCrashes(page);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  let release = () => {};
  try {
    await page.goto(claimOnEdge(space.claim!, web.origin), { waitUntil: "load" });
    await page.getByTestId("claim-name").fill("Backup fixture owner");
    await page.getByTestId("claim-username").fill("backupfixture");
    await page.getByTestId("claim-password").fill("fixture password 123");
    await page.getByTestId("claim-confirm").fill("fixture password 123");
    await page.getByTestId("claim-next").click();
    await page.getByTestId("claim-create").click();
    await dismissOnboarding(page);
    await page.getByTestId("shell").waitFor({ timeout: 30000 });
    await page.goto(`${web.origin}/console`, { waitUntil: "load" });
    await page.getByTestId("console").waitFor({ timeout: 30000 });
    await openConsolePage(page, "backups");
    await guard.check("after opening Backups");
    await page.getByTestId("backup-edit").click();
    await page.getByTestId("backup-path").fill(path.join(space.dir, "fixture-backups"));
    await page.getByTestId("backup-sheet").getByRole("button", { name: "Save", exact: true }).click();
    await page.getByText("Backup target saved", { exact: true }).waitFor();
    await guard.check("after saving the backup target");
    for (let index = 0; index < 3; index++) {
      await page.getByTestId("backup-run").click();
      await page.getByText("Backup completed", { exact: true }).waitFor();
      await page.waitForFunction(
        (count) => document.querySelectorAll('[data-testid^="restore-bkp_"]').length === count,
        index + 1,
      );
    }
    await guard.check("after three backups");
    const buttons = page.getByTestId(/^restore-bkp_/),
      a = (await buttons.nth(0).getAttribute("data-testid"))!.slice("restore-".length),
      b = (await buttons.nth(1).getAttribute("data-testid"))!.slice("restore-".length),
      // refused, and never previewed before: the app hands out an answer it already has for a moment (shell/session/shared-reads.ts), so a refusal of a or b would not be asked for
      refused = (await buttons.nth(2).getAttribute("data-testid"))!.slice("restore-".length);
    let hit = () => {},
      refusals = 0;
    const entered = new Promise<void>((resolve) => {
        hit = resolve;
      }),
      gate = new Promise<void>((resolve) => {
        release = resolve;
      });
    let expectedB: { fromSeq: number; toSeq: number } | undefined;
    await page.route("**/v1/backup/restore_preview*", async (route) => {
      const request = route.request(),
        id =
          request.method() === "GET"
            ? new URL(request.url()).searchParams.get("backupId")
            : request.postDataJSON().backupId;
      if (id === refused) {
        refusals++;
        await route.fulfill({
          status: 403,
          contentType: "application/json",
          body: JSON.stringify({
            error: {
              code: "permission.denied",
              message: "Fixture access denied",
              retryable: false,
              traceId: "0".repeat(32),
              next: [],
            },
          }),
        });
        return;
      }
      const response = await route.fetch(),
        body = await response.json();
      if (id === a) {
        hit();
        await gate;
      }
      if (id === b) expectedB = body.data;
      await route.fulfill({ response, json: body });
    });
    await page.getByTestId(`restore-${a}`).click();
    await entered;
    assert.equal(await page.getByTestId("backup-restore-confirm").count(), 0);
    await page.getByTestId(`restore-${b}`).click();
    await page.getByTestId("backup-restore-confirm").waitFor();
    assert.ok(expectedB);
    const note = page.getByTestId("section-Confirm restore");
    await note.getByText(new RegExp(`Restore sequence ${expectedB!.fromSeq} to ${expectedB!.toSeq}`)).waitFor();
    const selected = await note.innerText();
    const response = page.waitForResponse(
      (reply) =>
        reply.url().includes("restore_preview") &&
        (reply.url().includes(a) || reply.request().postData()?.includes(a) === true),
    );
    release();
    await response;
    await page.evaluate(
      () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
    );
    assert.equal(await note.innerText(), selected, "late preview A cannot replace selected B");
    await guard.check("after the late preview");
    await note.getByRole("button", { name: "Cancel", exact: true }).click();
    await page.getByTestId(`restore-${a}`).click();
    await page.getByTestId("backup-restore-confirm").waitFor();
    await page.getByTestId(`restore-${refused}`).click();
    await page.getByText(/No backup is selected for restore/).waitFor();
    assert.equal(await page.getByTestId("backup-restore-confirm").count(), 0);
    assert.equal(refusals, 1, "the refused preview was asked for");
    assert.deepEqual(errors, []);
    await guard.check("after the failed preview");
    const dir = process.env.VYRE_CONSOLE_SHOTS;
    if (dir) {
      fs.mkdirSync(dir, { recursive: true });
      await page.screenshot({ path: path.join(dir, "console-backup-preview-failure.png") });
    }
  } catch (error) {
    console.error(
      await page
        .locator("body")
        .innerText()
        .catch(() => "No page"),
    );
    throw error;
  } finally {
    release();
    await context.close();
    await browser.close();
    web.close();
    await space.stop();
    fs.rmSync(space.dir, { recursive: true, force: true });
  }
});
