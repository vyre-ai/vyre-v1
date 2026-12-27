// A project pressed in the last chats on Home opens the project itself, so its page says who answers. Before, the chat opened alone and nobody was named.
// Real daemon, real app export, real Chromium. Needs VYRE_APP_DIST; without it the test says so and skips.
import test from "node:test";
import assert from "node:assert/strict";
import { bootFreshSpace, claimOnEdge, edge, ownAgent } from "./real-app-harness.test.ts";

const shots = process.env["VYRE_SHOTS"];

test("the row of a project on Home opens the project, and the page says who answers", { timeout: 110_000 }, async (t) => {
  const dist = process.env["VYRE_APP_DIST"];
  if (!dist) return t.skip("VYRE_APP_DIST is not set");
  const pw = await import("playwright-core");
  const chromium = pw.chromium ?? (pw as unknown as { default: typeof pw }).default.chromium;
  const space = await bootFreshSpace();
  const web = await edge(dist, space.url);
  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  const errors: string[] = [];
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    const page = await context.newPage();
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(claimOnEdge(space.claim!, web.origin));
    await page.getByTestId("claim-name").fill("Olivia Owner");
    await page.getByTestId("claim-username").fill("olivia");
    await page.getByTestId("claim-password").fill("correct horse battery 9");
    await page.getByTestId("claim-confirm").fill("correct horse battery 9");
    await page.getByTestId("claim-next").click();
    await page.getByTestId("claim-create").click();
    await page.waitForFunction(() => !!localStorage.getItem("vyre.session.v1"), null, { timeout: 30_000 });
    const token = await page.evaluate(() => JSON.parse(localStorage.getItem("vyre.session.v1")!).sessions[location.origin].token as string);
    const api = async (cap: string, data: Record<string, unknown>): Promise<unknown> => {
      const r = await context.request.post(`${web.origin}/v1/${cap.replaceAll(".", "/")}`, { headers: { authorization: `Bearer ${token}` }, data });
      assert.equal(r.status(), 200, `${cap}: ${(await r.text()).slice(0, 300)}`);
      return ((await r.json()) as { data?: unknown }).data;
    };
    await ownAgent(api);
    await api("projects.create", { type: "project", title: "Spring flyer", idempotencyKey: "row-project" });

    const shot = async (name: string): Promise<void> => {
      if (!shots) return;
      for (const colorScheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme });
        await page.waitForTimeout(1500);
        await page.screenshot({ path: `${shots}/${name}-${colorScheme}.png` });
      }
      await page.emulateMedia({ colorScheme: "light" });
    };
    await page.goto(`${web.origin}/v2`);
    const row = page.locator('[data-act="recent-open"][data-t="Spring flyer"]').first();
    await row.waitFor({ timeout: 30_000 });
    await shot("1-home");
    await row.click();
    await page.getByText("Assistant will answer.").waitFor({ timeout: 15_000 });
    assert.equal(await page.getByText("Write @ and a name to ask someone.").count(), 0, "the bare page of a chat without its project");
    await shot("2-project");
    assert.deepEqual(errors, []);
  } catch (e) {
    if (shots) for (const [i, p] of browser.contexts().flatMap((c) => c.pages()).entries()) await p.screenshot({ path: `${shots}/failed-${i}.png` });
    throw e;
  } finally {
    await browser.close();
    web.close();
    await space.stop();
  }
});
