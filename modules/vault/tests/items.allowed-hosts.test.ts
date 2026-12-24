// Where a key may go (migration 0010, vault_item_hosts): a person names the hosts a sandbox may send an item's key to. The names are checked and cleaned, an agent never sets them, the item and `vault.use` say them,
// and an item with none keeps working as before (a request header made by the host) while a sandbox cannot use it.
// @reads /modules/vault/migrations/0010_allowed_hosts.sql
import test from "node:test";
import assert from "node:assert/strict";
import * as v from "../handlers/index.ts";
import * as u from "../handlers/use.ts";
import { AGENT, SECRET, contractErrors, harness } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";

type Json = Record<string, unknown>;
const out = (x: unknown): Json => x as Json;
let seq = 0;
const key = (): string => `hk-${++seq}`;

async function mine(h: Harness, scope: "mine" | "shared" = "mine"): Promise<string> {
  return String(out(out(await v.foldersCreate(h.ctx, { name: "Keys", scope, idempotencyKey: key() })).folder).id);
}
async function put(h: Harness, folderId: string, name: string, o: Json = {}): Promise<Json> {
  const made = out(
    await v.itemPut(h.ctx, {
      folderId,
      name,
      kind: "api_key",
      fields: [{ key: "api_key", value: SECRET }],
      idempotencyKey: key(),
      ...o,
    } as Parameters<typeof v.itemPut>[1]),
  );
  assert.deepEqual(contractErrors("vault.item.put", "out", made), []);
  return out(made.item);
}

test("an item can name its allowed hosts; the item and vault.use say them, cleaned and without repeats; an item with none says nothing", async () => {
  const h = harness();
  const f = await mine(h);
  const withHosts = await put(h, f, "Provider key", {
    allowedHosts: ["API.Example.com", "api.example.net", "api.example.com"],
  });
  assert.deepEqual(withHosts["allowedHosts"], ["api.example.com", "api.example.net"]);
  const none = await put(h, f, "Other key");
  assert.equal("allowedHosts" in none, false);
  const used = out(await u.use(h.ctx, { item: "Provider key" }));
  assert.deepEqual(used["allowedHosts"], ["api.example.com", "api.example.net"]);
  assert.deepEqual(contractErrors("vault.use", "out", used), []);
  assert.equal("allowedHosts" in out(await u.use(h.ctx, { item: "Other key" })), false);
  assert.equal(JSON.stringify(h.rows(`SELECT * FROM vault_item_hosts`)).includes(SECRET), false);
});

test("an update sets and clears them, and the change is in the item's history", async () => {
  const h = harness();
  const f = await mine(h);
  const it = await put(h, f, "Provider key");
  // a newly allowed website is a new place for the saved key to go: without the key typed again it is refused and nothing changes
  await assert.rejects(v.itemUpdate(h.ctx, { itemId: String(it["id"]), allowedHosts: ["api.example.com"] }), /Enter the key again/);
  assert.equal(h.rows(`SELECT * FROM vault_item_hosts`).length, 0);
  const again = { itemId: String(it["id"]), allowedHosts: ["api.example.com"], fieldsSet: [{ key: "api_key", value: SECRET }] };
  const set = out(out(await v.itemUpdate(h.ctx, again)).item);
  assert.deepEqual(set["allowedHosts"], ["api.example.com"]);
  assert.ok(
    h
      .rows(`SELECT * FROM vault_history WHERE "itemId" = ?`, String(it["id"]))
      .some((r) => String(r["detail"]).includes("allowedHosts")),
  );
  const cleared = out(out(await v.itemUpdate(h.ctx, { itemId: String(it["id"]), allowedHosts: [] })).item);
  assert.equal("allowedHosts" in cleared, false);
  assert.equal(h.rows(`SELECT * FROM vault_item_hosts`).length, 0);
});

test("a name the sandbox's allow-list could not hold is refused in plain words", async () => {
  const h = harness();
  const f = await mine(h);
  for (const bad of [
    "10.0.0.1",
    "http://api.example.com",
    "api.example.com/v1",
    "*",
    "*.*.example.com",
    "*.example.com",
    "api.example.com.",
    "github.io",
    "co.uk",
    "vercel.app",
    "bücher.example.com",
    "localhost",
    "",
  ]) {
    await assert.rejects(() => put(h, f, `K ${bad}`, { allowedHosts: [bad] }), /not a host name/, bad);
  }
  await assert.rejects(
    () => put(h, f, "Too many", { allowedHosts: Array.from({ length: 21 }, (_, i) => `h${i}.example.com`) }),
    /20/,
  );
});

test("an agent never sets where a key may go, not even one acting for the owner", async () => {
  const h = harness();
  const f = await mine(h, "shared");
  const it = await put(h, f, "Provider key");
  h.grant(AGENT, String(it["id"]), "edit");
  h.actAs("agent", AGENT);
  await assert.rejects(
    () => v.itemUpdate(h.ctx, { itemId: String(it["id"]), allowedHosts: ["evil.example.com"] }),
    /Only a person sets where a key may be sent/,
  );
  assert.equal(h.rows(`SELECT * FROM vault_item_hosts`).length, 0);
});
