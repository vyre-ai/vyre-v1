// The map of the business, in a real browser on its sample.
import test from "node:test";
// @reads /ui/src/v2/dashboard/index.ts
// @reads /ui/src/v2/dashboard/business.ts
// @reads /ui/src/v2/dashboard/sample.ts
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";

test.after(closeBrowser);
const open = async (width?: number) => {
  const s = await openSurface("dashboard", { now: "2026-12-22T03:00:00Z", ...(width ? { size: { width, height: 844 }, touch: true } : {}) });
  await s.waitFor('[data-a="tab"][data-v="map"]');
  await s.click('[data-a="tab"][data-v="map"]');
  await s.waitFor('.db-th[data-v="customer"] >> text=214');
  return s;
};

test("the map says what there is, how many, how it connects and the company's words for it", async () => {
  const s = await open();
  assert.match(await s.text(".db-say"), /Your business\. 6 things, 5 links\./);
  assert.equal(await s.count(".db-ln path"), 5);
  await s.click('.db-th[data-v="customer"]');
  const about = await s.text(".db-about");
  assert.match(about, /214 now/);
  assert.match(about, /A business whose payment covers today\./);
  assert.match(about, /Was: Leads/);
  assert.match(about, /Used by\s*Payments/);
  await s.click(".db-about >> text=Open the list");
  assert.deepEqual((await s.events()).filter((e) => e.open).map((e) => e.open), [{ kind: "data", id: "customer" }]);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("on a phone it is a list that says what each is joined to", async () => {
  const s = await open(390);
  assert.match(await s.text('.db-th[data-v="customer"]'), /Joined to Leads, Payments/);
  await s.click('.db-th[data-v="customer"]');
  assert.match(await s.text(".db-about"), /Open the list/);
  assert.deepEqual(s.errors(), []);
  await s.close();
});
