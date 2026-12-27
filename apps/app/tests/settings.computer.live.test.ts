// Lines of the 2.0 Settings that lead to another page, pressed at computer width on a real Vyre as owner, then Back. Its own file: the phone walk fills the time one file may take.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { bootFreshSpace, claimOnEdge, edge, ownAgent } from "./real-app-harness.test.ts";

const PASSWORD = "correct horse battery 9";

// On a computer the window is mounted by the shell, not the phone route, so the way back is pressed here too.
test("computer: the way back reopens the part it was pressed in", { timeout: 300_000 }, async (t) => {
  const dist = process.env["VYRE_APP_DIST"];
  if (!dist) {
    t.skip("VYRE_APP_DIST required: the walk needs the web export");
    return;
  }
  const { chromium } = await import("playwright-core");
  const exe = process.env["CHROME_BIN"] || chromium.executablePath();
  assert.ok(fs.existsSync(exe));
  const space = await bootFreshSpace(),
    web = await edge(path.resolve(dist), space.url),
    browser = await chromium.launch({ executablePath: exe, args: ["--no-sandbox"] });
  try {
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" })).newPage();
    page.setDefaultTimeout(15_000);
    await page.goto(claimOnEdge(space.claim!, web.origin), { timeout: 60_000 });
    await page.getByTestId("claim-name").fill("Olivia Owner");
    await page.getByTestId("claim-username").fill("olivia");
    await page.getByTestId("claim-password").fill(PASSWORD);
    await page.getByTestId("claim-confirm").fill(PASSWORD);
    await page.getByTestId("claim-next").click();
    await page.getByTestId("claim-create").click();
    await page.getByTestId("shell").first().waitFor({ timeout: 60_000 });
    // without an agent of their own a person gets the first page instead of Settings
    await ownAgent(async (cap, data) => {
      const token = await page.evaluate(() => (Object.values(JSON.parse(localStorage.getItem("vyre.session.v1")!).sessions)[0] as { token: string }).token);
      const r = await page.request.post(`${web.origin}/v1/${cap.replaceAll(".", "/")}`, { headers: { authorization: `Bearer ${token}` }, data });
      assert.equal(r.status(), 200, `${cap}: ${await r.text()}`);
      return (await r.json()).data;
    });
    const shots = process.env["VYRE_PHONE_SHOTS"];
    if (shots) fs.mkdirSync(shots, { recursive: true });
    const faults: string[] = [];
    const home = async () => {
      await page.goto(`${web.origin}/v2/w/settings`);
      await page.locator("[data-a=part]").first().waitFor({ timeout: 40_000 });
    };
    await home();
    const parts = [...new Set(await page.locator("[data-a=part]").evaluateAll((all) => all.map((x) => (x as { dataset: Record<string, string> }).dataset["part"]!)))];
    let pressed = 0;
    for (const part of parts) {
      const show = async () => {
        await home();
        await page.locator(`[data-part="${part}"]`).first().click();
        await page.locator(`[data-panel="${part}"]`).waitFor();
        // the lines arrive with the company data
        await page.waitForTimeout(600);
      };
      await show();
      const ids = await page.locator(`[data-panel="${part}"] [data-a=older]`).evaluateAll((all) => all.map((x) => (x as { dataset: Record<string, string> }).dataset["id"]!));
      for (const id of new Set(ids)) {
        await show();
        await page.locator(`[data-panel="${part}"] [data-a=older][data-id="${id}"]`).first().click();
        await page.getByTestId("back-to-vyre").click({ timeout: 40_000 });
        const back = await page.locator(`[data-panel="${part}"]`).waitFor({ timeout: 40_000 }).then(() => true, () => false);
        if (shots) await page.screenshot({ path: `${shots}/computer-back-${id}.png` });
        if (!back) faults.push(`"${id}": the way back does not reopen "${part}"`);
        pressed++;
      }
    }
    assert.ok(pressed > 0, "no line was pressed");
    assert.deepEqual(faults, []);
  } finally {
    await browser.close();
    web.close();
    await space.stop();
  }
});
