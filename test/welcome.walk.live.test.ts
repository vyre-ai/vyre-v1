// A new owner opens the claim link with the new welcome switched on: the real web app and a real, empty Space server in a real Chromium.
//   1 welcome, then name and password, then the recovery key, then "I saved it": the account is made and the next page is the agent's face
//   2 closing and opening the link again comes back to the same page, not to the start and not to an error
//   3 the answer to "make my account" is lost: no way back to a second key; pressing again says the link is used, and the password signs in
//   4 with ?welcome=0 the claim link shows the page it showed before
// Needs a Chromium (CHROME_BIN) and a web export (VYRE_APP_DIST); VYRE_REQUIRE_CHROME=1 makes a missing one a failure.
import test from "node:test";
import assert from "node:assert/strict";
import { PASSWORD, open, picture, step, toKey } from "./support/welcome-walk.ts";

test("a new owner goes from the claim link to an account, and a reload comes back to the same page", async (t) => {
  const w = await open(t);
  if (!w) return;
  const { page } = w;
  await page.goto(w.on);
  await step(page, "door");
  await picture(page, "1-door");
  await toKey(page);
  await picture(page, "2-key");
  await page.click('.lay.on [data-a="kept"]');
  // one person, on an address of this computer: no word about a license, straight on to the agent
  await step(page, "face");
  await picture(page, "3-face");
  await page.reload();
  await step(page, "face");
  await picture(page, "4-face-again");
  assert.deepEqual(w.broke, []);
});

test("dark chosen on the welcome is still dark on Home, and after a reload", async (t) => {
  const w = await open(t);
  if (!w) return;
  const { page } = w;
  await page.goto(w.on);
  await step(page, "door");
  await page.click('[data-a="sun"]');
  await page.waitForFunction(() => document.documentElement.getAttribute("data-theme") === "dark", undefined, { timeout: 8000 });
  await toKey(page);
  await page.click('.lay.on [data-a="kept"]');
  await step(page, "face");
  for (const visit of [1, 2]) {
    await page.goto(new URL("/v2", w.link).href);
    await page.waitForSelector('[data-testid="v2-surface"]', { timeout: 60_000 });
    await page.waitForTimeout(2000); // the saved settings of this person have been read by now
    assert.equal(await page.$eval('[data-testid="v2-surface"]', (e) => e.getAttribute("data-theme")), "dark", `visit ${visit}`);
  }
  assert.deepEqual(w.broke, []);
});

test("the answer is lost on the way back: no second key is offered, and the password signs in", async (t) => {
  const w = await open(t);
  if (!w) return;
  const { page } = w;
  await page.goto(w.on);
  await toKey(page);
  // the server makes the account and its answer never arrives
  await page.route("**/v1/identity/claim_owner", async (r) => {
    await r.fetch();
    await r.abort();
  }, { times: 1 });
  await page.click('.lay.on [data-a="kept"]');
  await page.waitForSelector('.lay.on [data-r="err"]:not(:empty)');
  await picture(page, "5-lost");
  assert.equal(await page.locator('.lay.on [data-a="back"]').isVisible(), false);
  await page.click('.lay.on [data-a="kept"]');
  await page.waitForSelector('.lay.on [data-a="signin"]');
  await picture(page, "6-used");
  await page.click('.lay.on [data-a="signin"]');
  await page.fill('.lay.on [data-k="pw"]', PASSWORD);
  await page.click('.lay.on [data-a="next"]');
  await step(page, "face");
  assert.deepEqual(w.broke, []);
});

test("with ?welcome=0 the claim link shows the page it showed before", async (t) => {
  const w = await open(t);
  if (!w) return;
  await w.page.goto(w.link.replace("#", "?welcome=0#"));
  await w.page.waitForSelector('[data-testid="v2-surface"] input', { timeout: 60_000 });
  assert.equal(await w.page.locator(".v2-welcome").count(), 0);
});
