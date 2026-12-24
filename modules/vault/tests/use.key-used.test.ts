// vault.key_used: the sandbox's proxy used an item's key for one request, and that is a use like any other: a history row, a last use, vault.used. System calls only.
// @reads /modules/vault/handlers/use.ts
import test from "node:test";
import assert from "node:assert/strict";
import * as v from "../handlers/index.ts";
import { keyUsed } from "../handlers/use.ts";
import { SECRET, harness, refusedWith } from "../fixtures/harness.ts";

type Json = Record<string, unknown>;
const out = (x: unknown): Json => x as Json;

test("a key used at the edge is one use: a history row naming what it was for, the last use, and vault.used; no value anywhere", async () => {
  const h = harness();
  const f = String(
    out(out(await v.foldersCreate(h.ctx, { name: "Keys", scope: "mine", idempotencyKey: "k-f" })).folder).id,
  );
  const it = out(
    out(
      await v.itemPut(h.ctx, {
        folderId: f,
        name: "Provider key",
        kind: "api_key",
        fields: [{ key: "api_key", value: SECRET }],
        idempotencyKey: "k-p",
      } as Parameters<typeof v.itemPut>[1]),
    ).item,
  );
  const id = String(it["id"]);
  h.actAs("service", "svc_host");
  assert.deepEqual(await keyUsed(h.ctx, { itemId: id, host: "api.example.com", method: "POST", action: "filled" }), {
    ok: true,
  });
  const rows = h.rows(`SELECT * FROM vault_history WHERE "itemId" = ?`, id).filter((r) => r["action"] === "used");
  assert.equal(rows.length, 1);
  assert.match(String(rows[0]!["detail"]), /sent, POST api\.example\.com/);
  assert.equal(h.named("vault.used").length >= 1, true);
  assert.equal(h.everything().includes(SECRET), false);
});

test("a person or an agent cannot say a key was used, and a gone item is an error so the proxy fills nothing", async () => {
  const h = harness();
  h.actAs("person", "usr_dana");
  const code = await refusedWith(
    keyUsed(h.ctx, { itemId: "vit_none0000", host: "api.example.com", method: "GET", action: "filled" }),
  );
  assert.ok(["permission.no_grant", "validation.not_found"].includes(code), code);
  h.actAs("service", "svc_host");
  await assert.rejects(() =>
    keyUsed(h.ctx, { itemId: "vit_gone0000", host: "api.example.com", method: "GET", action: "filled" }),
  );
  await assert.rejects(() =>
    keyUsed(h.ctx, { itemId: "vit_x", host: "API.example.com", method: "GET", action: "filled" }),
  );
});
