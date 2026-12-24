// Where within its allowed hosts a key may be used (migration 0011, vault_item_shape): path prefixes and methods, set by a person only, said in plain words on the item ("Only for: POST /v1/messages"),
// and returned by vault.use so the sandbox's proxy fills the key only for a matching request.
// @reads /modules/vault/migrations/0011_allowed_shape.sql
import test from "node:test";
import assert from "node:assert/strict";
import * as v from "../handlers/index.ts";
import * as u from "../handlers/use.ts";
import { AGENT, SECRET, contractErrors, harness } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";

type Json = Record<string, unknown>;
const out = (x: unknown): Json => x as Json;
let seq = 0;
const key = (): string => `sk-${++seq}`;

async function folder(h: Harness, scope: "mine" | "shared" = "mine"): Promise<string> {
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

test("an item can be limited to paths and methods; the item says it in plain words and vault.use returns the lists", async () => {
  const h = harness();
  const f = await folder(h);
  const it = await put(h, f, "Provider key", {
    allowedHosts: ["api.anthropic.com"],
    allowedPaths: ["/v1/messages", "/v1/models"],
    allowedMethods: ["post", "GET"],
  });
  assert.deepEqual(it["allowedPaths"], ["/v1/messages", "/v1/models"]);
  assert.deepEqual(it["allowedMethods"], ["POST", "GET"]);
  assert.equal(it["onlyFor"], "POST or GET /v1/messages, /v1/models");
  const used = out(await u.use(h.ctx, { item: "Provider key" }));
  assert.deepEqual(used["allowedPaths"], ["/v1/messages", "/v1/models"]);
  assert.deepEqual(used["allowedMethods"], ["POST", "GET"]);
  assert.deepEqual(contractErrors("vault.use", "out", used), []);
  const none = await put(h, f, "Plain key", { allowedHosts: ["api.anthropic.com"] });
  assert.equal("onlyFor" in none, false, "no limit says nothing: any path, any method");
});

test("an update sets and clears the limits, and the change is in the history", async () => {
  const h = harness();
  const f = await folder(h);
  const it = await put(h, f, "Provider key", { allowedHosts: ["api.anthropic.com"] });
  const set = out(
    out(await v.itemUpdate(h.ctx, { itemId: String(it["id"]), allowedPaths: ["/v1"], allowedMethods: ["POST"] })).item,
  );
  assert.equal(set["onlyFor"], "POST /v1");
  assert.ok(
    h
      .rows(`SELECT * FROM vault_history WHERE "itemId" = ?`, String(it["id"]))
      .some((r) => String(r["detail"]).includes("allowedPaths")),
  );
  const cleared = out(
    out(await v.itemUpdate(h.ctx, { itemId: String(it["id"]), allowedPaths: [], allowedMethods: [] })).item,
  );
  assert.equal("onlyFor" in cleared, false);
  assert.equal(h.rows(`SELECT * FROM vault_item_shape`).length, 0);
});

test("a path that is not a plain prefix, or a method that is not a method, is refused in plain words", async () => {
  const h = harness();
  const f = await folder(h);
  for (const bad of ["v1", "/v1/../x", "/v1//x", "/v1?x=1", "/v1/%2e", "https://x.example.com/v1", "/v1;x"])
    await assert.rejects(
      () => put(h, f, `P ${bad}`, { allowedHosts: ["api.anthropic.com"], allowedPaths: [bad] }),
      /not a path prefix/,
      bad,
    );
  await assert.rejects(
    () => put(h, f, "M", { allowedHosts: ["api.anthropic.com"], allowedMethods: ["FETCH"] }),
    /not a method/,
  );
});

test("an agent never sets where within a host a key may be used", async () => {
  const h = harness();
  const f = await folder(h, "shared");
  const it = await put(h, f, "Provider key", { allowedHosts: ["api.anthropic.com"], allowedPaths: ["/v1/messages"] });
  h.grant(AGENT, String(it["id"]), "edit");
  h.actAs("agent", AGENT);
  await assert.rejects(
    () => v.itemUpdate(h.ctx, { itemId: String(it["id"]), allowedPaths: [] }),
    /Only a person sets where a key may be used/,
  );
  assert.equal(h.rows(`SELECT * FROM vault_item_shape`).length, 1, "the limit is as it was");
});

test("an item can name the places a key may stand in besides a header; a bad place is refused; vault.use returns them", async () => {
  const h = harness();
  const f = await folder(h);
  const it = await put(h, f, "Older API", {
    allowedHosts: ["api.example.com"],
    allowedPlaces: ["query:api_key", "json:auth.token", "form:token"],
  });
  assert.deepEqual(it["allowedPlaces"], ["query:api_key", "json:auth.token", "form:token"]);
  const used = out(await u.use(h.ctx, { item: "Older API" }));
  assert.deepEqual(used["allowedPlaces"], ["query:api_key", "json:auth.token", "form:token"]);
  assert.deepEqual(contractErrors("vault.use", "out", used), []);
  for (const bad of ["header:x", "query:", "json:a b", "cookie:x", "x"])
    await assert.rejects(
      () => put(h, f, `B ${bad}`, { allowedHosts: ["api.example.com"], allowedPlaces: [bad] }),
      /not a place/,
      bad,
    );
  const cleared = out(out(await v.itemUpdate(h.ctx, { itemId: String(it["id"]), allowedPlaces: [] })).item);
  assert.equal("allowedPlaces" in cleared, false);
});
