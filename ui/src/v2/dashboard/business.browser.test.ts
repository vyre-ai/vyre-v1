// The map of the business, in a real browser on its sample.
import test from "node:test";
// @reads /ui/src/v2/dashboard/index.ts
// @reads /ui/src/v2/dashboard/business.ts
// @reads /ui/src/v2/dashboard/sample.ts
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";

// @reads /ui/src/v2/dashboard/addapp.ts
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
  assert.match(about, /A business that has bought from us\./);
  assert.match(about, /Connects to\s*Leads/);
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

test("renaming a thing and connecting two ask first, then the map shows it", async () => {
  const s = await open();
  await s.click('.db-th[data-v="customer"]');
  await s.click('.db-about >> [data-a="rename"]');
  await s.fill('.db-rename [name="many"]', "Clients");
  await s.click(".db-rename >> button.db-b1");
  await s.waitFor('.db-th[data-v="customer"] >> text=Clients');
  await s.click(".db-connect summary");
  await s.click('.db-connect >> [data-a="connectto"] >> text=Ads');
  assert.match(await s.text(".db-about"), /Connect Clients and Ads\?/);
  assert.equal(await s.count(".db-ln path"), 5);
  await s.click('.db-about >> [data-a="yes"]');
  await s.waitFor(".db-chg >> text=are connected");
  assert.equal(await s.count(".db-ln path"), 6);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("the numbers offer a connected app's key numbers, and pressing asks the person's agent", async () => {
  const s = await openSurface("dashboard", { now: "2026-12-22T03:00:00Z", size: { width: 390, height: 844 }, touch: true });
  await s.waitFor('[data-a="key-numbers"]');
  assert.equal(await s.text('[data-a="key-numbers"]'), "Key numbers from Stripe");
  // on the screen, not below it: the page does not scroll for it
  assert.ok((await s.page.evaluate<number>(`document.querySelector('[data-a="key-numbers"]').getBoundingClientRect().bottom - window.innerHeight`)) <= 0);
  await s.click('[data-a="key-numbers"]');
  await s.waitFor(".db-add-open >> text=Your agent answers in your chat");
  assert.equal(await s.count('[data-a="key-numbers"]'), 0);
  assert.match(JSON.stringify(await s.events()), /connection con_stripe.*numbers\.suggest.*Change nothing/);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("an app's docs show what it holds and what each action does before anything is connected", async () => {
  const s = await open(390);
  await s.click('[data-a="add-app"]');
  await s.fill('.db-add [name="docs"]', "Stripe");
  await s.click(".db-add >> button.db-b1");
  await s.waitFor(".db-found");
  const found = await s.text(".db-found");
  assert.match(found, /A first look at Stripe[\s\S]*only some of what it can look up/);
  assert.match(found, /7 actions: 4 read\s*2 change\s*1 delete/);
  assert.match(found, /Nothing is connected yet/);
  await s.click('[data-a="use-app"]');
  await s.waitFor(".db-chg >> text=Your agent answers");
  assert.match(JSON.stringify(await s.events()), /The app is called Stripe\..*Vault/);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("the numbers have no switch at the top: a quiet link leads to the map and one leads back", async () => {
  const s = await openSurface("dashboard", { now: "2026-12-22T03:00:00Z" });
  await s.waitFor(".db-top .db-say");
  assert.equal(await s.count(".db-top [data-a=\"tv\"]"), 1);
  assert.equal(await s.count("[role=tab]"), 0);
  await s.click(".db-cap [data-a=\"tab\"][data-v=\"map\"]");
  await s.waitFor(".db-th[data-v=\"customer\"]");
  await s.click("[data-a=\"tab\"][data-v=\"numbers\"]");
  await s.waitFor(".db-top .db-say");
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("a suggested word waits on its list with what it would count, and an admin's yes puts it in force", async () => {
  const s = await open();
  assert.match(await s.text('.db-th[data-v="customer"]'), /1 word to check/);
  await s.click('.db-th[data-v="customer"]');
  assert.match(await s.text(".db-wait"), /Active customers.*A customer whose status is active\..*Counts customers where status is active\./s);
  await s.click('[data-a="use-word"]');
  await s.waitFor(".db-chg >> text=Everyone now means this by active customers");
  assert.equal(await s.count(".db-wait"), 0);
  assert.deepEqual(s.errors(), []);
  await s.close();
});
