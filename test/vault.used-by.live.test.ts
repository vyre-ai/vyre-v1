// Ticket 329, on a real server: an opened key says which website and project name it, and only to someone who may show it.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { bootReach, type Reach } from "./support/reach-kit.ts";

let r: Reach;
before(async () => { r = await bootReach(); });
after(async () => { await r?.stop(); });

const KEY = "sk_live_not.a.real.key.only.for.this.test.58fd"; // not shaped like a real key: GitHub refuses a push that holds one

test("the owner of a key reads its ending and the website, its project and the Automation that use it; a person it is not shared with reads nothing", async () => {
  const folderId = (await r.must("owner", "vault.folders.create", { name: "Keys", scope: "mine" })).folder.id;
  const item = (await r.must("owner", "vault.item.put", { folderId, name: "Stripe", kind: "api_key", fields: [{ key: "api_key", value: KEY, secret: true }] })).item;
  await r.must("owner", "projects.create", { type: "project", title: "Spring launch" });
  const project = (await r.must("owner", "projects.list", {})).projects.find((p: { title: string }) => p.title === "Spring launch");
  const site = (await r.must("owner", "sites.create", { name: "Shop front", kind: "site", access: "space", folderId: project.folderId })).site;
  await r.must("owner", "sites.env_set", { siteId: site.siteId, entries: [{ name: "STRIPE_KEY", vaultHandle: `${item.handle}.api_key` }] });

  await r.must("owner", "automations.key_hosts.allow", { vaultItemId: item.id, host: "api.stripe.com" });
  await r.must("owner", "automations.create", { name: "Invoices", definition: { triggers: [{ key: "manual" }], nodes: [{ id: "get", key: "http_request", title: "Get", input: { method: "GET", url: "https://api.stripe.com/v1/charges", auth: { kind: "bearer", handle: item.handle } } }] } });

  const got = await r.must("owner", "vault.item.get", { itemId: item.id, details: true });
  assert.equal(got.hint, "sk_live_••••58fd");
  assert.deepEqual(got.uses, [{ id: "", name: "Invoices", kind: "automation" }, { id: site.siteId, name: "Shop front", kind: "site" }, { id: project.projectId, name: "Spring launch", kind: "project" }]);
  assert.equal(JSON.stringify(got).includes(KEY), false);

  const other = await r.as("member", "vault.item.get", { itemId: item.id, details: true });
  assert.notEqual(other.status, 200);
  assert.equal(JSON.stringify(other.data).includes("58fd"), false);
});
