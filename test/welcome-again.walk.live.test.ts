// The same claim link opened again after the account was made: on a second device, and after the sign-in ended.
// Needs a Chromium (CHROME_BIN) and a web export (VYRE_APP_DIST); VYRE_REQUIRE_CHROME=1 makes a missing one a failure.
import test from "node:test";
import assert from "node:assert/strict";
import { PASSWORD, open, picture, step, toKey } from "./support/welcome-walk.ts";
import type { Page } from "./support/welcome-walk.ts";

/** A page that comes after the face, or Vyre itself: which one depends on what this server has connected. */
async function pastFace(page: Page): Promise<void> {
  await page.waitForFunction(() => location.pathname === "/v2" || ["ai", "chats", "knows", "home"].includes(document.querySelector(".v2-welcome")?.getAttribute("data-step") ?? ""), undefined, { timeout: 30_000 }).catch(async (e) => {
    throw new Error("stayed at " + (await page.evaluate(() => location.pathname + " | " + document.querySelector(".v2-welcome")?.getAttribute("data-step") + " | " + document.querySelector(".win")?.textContent)) + " " + String(e));
  });
}

/** The used link on a device that has nothing kept: the claim says it is used, and the password signs in. */
async function signInByLink(page: Page, on: string): Promise<void> {
  await page.goto(on);
  await step(page, "door");
  await page.click('.lay.on [data-v="have"]');
  await step(page, "you");
  await page.fill('.lay.on [data-k="user"]', "ilian");
  await page.fill('.lay.on [data-k="pw"]', PASSWORD);
  await page.click('.lay.on [data-a="next"]');
}

test("a second device does not ask for a face again, and the owner's link offers no invitation", async (t) => {
  const w = await open(t);
  if (!w) return;
  await w.page.goto(w.on);
  await step(w.page, "door");
  assert.equal(await w.page.locator('.lay.on [data-v="invited"]').count(), 0);
  await picture(w.page, "1-door");
  await toKey(w.page);
  await w.page.click('.lay.on [data-a="kept"]');
  await step(w.page, "face");
  await w.page.fill(".lay.on .nm", "Rexona");
  await w.page.click(".lay.on .go");
  await pastFace(w.page);
  const second = await w.other();
  await signInByLink(second, w.on);
  await pastFace(second);
  await picture(second, "7-second-device");
  assert.deepEqual(w.broke, []);
});

test("a sign-in that ended half way leads back to the sign-in page", async (t) => {
  const w = await open(t);
  if (!w) return;
  const { page } = w;
  await page.goto(w.on);
  await toKey(page);
  await page.click('.lay.on [data-a="kept"]');
  await step(page, "face");
  // the server no longer knows this sign-in
  await page.route("**/v1/**", (r) => r.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ error: { code: "auth.unauthenticated", message: "You are signed out." } }) }));
  await page.reload();
  await step(page, "you");
  await page.unroute("**/v1/**");
  await page.waitForSelector('.lay.on [data-k="pw"]');
  await picture(page, "8-ended");
  assert.deepEqual(w.broke, []);
});
