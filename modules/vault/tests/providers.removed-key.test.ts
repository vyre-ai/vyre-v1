// Two things an AI account must not leave behind: a key written into its address (ticket 750), which every person who lists the accounts would read, and the locked key of an account that was
// removed (ticket 751), which could be brought back from Trash and read again. Removing erases the stored value; Move to Trash does not.
// @reads /modules/vault/handlers/providers.ts
// @reads /modules/vault/handlers/erase-key.ts
import test from "node:test";
import assert from "node:assert/strict";
import * as v from "../handlers/index.ts";
import * as p from "../handlers/providers.ts";
import * as sk from "../handlers/space-key.ts";
import * as u from "../handlers/use.ts";
import { addressProblem } from "../handlers/provider-defs.ts";
import { ADMIN, MAYA, SECRET, contractErrors, harness, refusedWith } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";

type Json = Record<string, unknown>;
const out = (x: unknown): Json => x as Json;
let seq = 0;
const key = (): string => `rk-${++seq}`;
const sealed = (h: Harness, itemId: unknown): number => h.rows(`SELECT * FROM vault_secret WHERE "itemId" = ?`, String(itemId)).length;
const addKey = async (h: Harness, extra: Json = {}): Promise<Json> =>
  out(
    out(await p.add(h.ctx, { providerKey: "anthropic", connection: "api_key", scope: "mine", apiKey: SECRET, idempotencyKey: key(), ...extra } as never))
      .provider,
  );

test("an address with anything after a ? or # is refused, and the words say where the key goes", () => {
  for (const bad of ["https://llm.acme.test/v1?key=abc", "https://llm.acme.test/v1?api-version=2", "https://llm.acme.test/v1#token=abc"]) {
    assert.match(addressProblem(bad, true) ?? "", /key field/, bad);
    assert.match(addressProblem(bad, false) ?? "", /key field/, bad);
  }
  assert.equal(addressProblem("https://llm.acme.test/v1", true), null);
});

test("an account saved earlier with a key in its address is listed without it and says so", async () => {
  const h = harness();
  const row = await addKey(h, { address: "https://llm.acme.test/v1" });
  h.ctx.db.run(`UPDATE vault_provider_extra SET "address" = ? WHERE "providerId" = ?`, "https://u:pw@llm.acme.test/v1?key=sk-in-the-address#frag", String(row.id));
  const listed = out(await p.list(h.ctx, {})).providers as Json[];
  assert.deepEqual(contractErrors("providers.list", "out", { providers: listed }), []);
  assert.deepEqual([listed[0]!.address, listed[0]!.keyInAddress], ["https://llm.acme.test/v1", true]);
  assert.ok(!JSON.stringify(listed).includes("sk-in-the-address"));
  h.cleanup();
});

test("removing an account erases its stored key, so it cannot be brought back and read", async () => {
  const h = harness();
  const row = await addKey(h);
  assert.equal(sealed(h, row.itemId), 1);
  await p.remove(h.ctx, { providerId: String(row.id) });
  assert.equal(sealed(h, row.itemId), 0, "the locked key is gone");
  assert.equal(await refusedWith(v.itemRestore(h.ctx, { itemId: String(row.itemId) })), "validation.precondition_failed");
  h.cleanup();
});

test("a key another account still uses stays, and Move to Trash erases nothing", async () => {
  const h = harness();
  const row = await addKey(h);
  h.ctx.db.run(
    `INSERT INTO vault_provider ("id", "providerKey", "connection", "scope", "owner", "itemId", "spaceMayUse", "state", "createdAt", "deleted_at") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    "prv_other", "anthropic", "api_key", "mine", MAYA, String(row.itemId), 0, "ok", h.ctx.now(), null,
  );
  await p.remove(h.ctx, { providerId: String(row.id) });
  assert.equal(sealed(h, row.itemId), 1, "the other account still opens it");
  assert.equal(h.rows(`SELECT deleted_at FROM vault_meta WHERE id = ?`, String(row.itemId))[0]!.deleted_at, null);
  await v.itemDelete(h.ctx, { itemId: String(row.itemId) });
  assert.equal(sealed(h, row.itemId), 1, "Trash keeps it");
  await v.itemRestore(h.ctx, { itemId: String(row.itemId) });
  h.cleanup();
});

test("replacing and removing the key everyone uses erases the old one", async () => {
  const h = harness();
  u.configureVault({ sinks: {}, probe: async () => ({ ok: true, models: ["m"] }) });
  h.allow(ADMIN, "policy.manage");
  h.grant(ADMIN, "spc_vault", "manage");
  h.actAs("person", ADMIN);
  const itemNow = (): string => String(h.rows(`SELECT "itemId" FROM vault_provider WHERE "deleted_at" IS NULL`)[0]!.itemId);
  await sk.set(h.ctx, { providerKey: "opencode-go", apiKey: SECRET, idempotencyKey: key() });
  const first = itemNow();
  await sk.set(h.ctx, { providerKey: "opencode-go", apiKey: `${SECRET}-2`, idempotencyKey: key() });
  const second = itemNow();
  assert.deepEqual([sealed(h, first), sealed(h, second)], [0, 1]);
  await sk.remove(h.ctx, {} as never);
  assert.equal(sealed(h, second), 0);
  u.configureVault(null);
  h.cleanup();
});
