// vault.key_used: the sandbox's proxy used an item's key for one request, and that is a use like any other: a history row, a last use, vault.used. System calls only.
// @reads /modules/vault/handlers/use.ts
import test from "node:test";
import assert from "node:assert/strict";
import * as v from "../handlers/index.ts";
import { keyUsed, secretPort } from "../handlers/use.ts";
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

test("a key the server reads for itself (mail, backup, a connection) counts as used, so it is never called unused", async () => {
  const h = harness();
  try {
    const f = String(out(out(await v.foldersCreate(h.ctx, { name: "Keys", scope: "shared", idempotencyKey: "k-f" })).folder).id);
    const it = out(
      out(
        await v.itemPut(h.ctx, {
          folderId: f,
          name: "Mail Key",
          kind: "api_key",
          fields: [{ key: "api_key", value: SECRET }],
          idempotencyKey: "k-p",
        } as Parameters<typeof v.itemPut>[1]),
      ).item,
    );
    const last = () => h.rows(`SELECT "lastUsedAt", "updatedAt" FROM vault_meta WHERE id = ?`, String(it["id"]))[0]!;
    assert.equal(last()["lastUsedAt"], null);
    const changed = last()["updatedAt"];
    let now = 1_800_000_000_000;
    const port = secretPort(h.ctx.db, () => now);
    assert.equal(await port.secret("#Mail_Key.api_key", "spc_vault"), SECRET);
    assert.equal(last()["lastUsedAt"], now);
    assert.equal(last()["updatedAt"], changed, "using a key is not editing it");
    // a mail check every few seconds does not write every time
    const first = now;
    now += 60_000;
    await port.secret("#Mail_Key.api_key", "spc_vault");
    assert.equal(last()["lastUsedAt"], first);
    now = first + 3_600_000;
    await port.secret("#Mail_Key.api_key", "spc_vault");
    assert.equal(last()["lastUsedAt"], now);
  } finally {
    h.cleanup();
  }
});
