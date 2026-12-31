// An AI account removed before removing erased its key (ticket 751) leaves the key stored. Its owner can see that and wipe it on their own press; a key anything can still use is never listed or wiped.
// @reads /modules/vault/handlers/leftover-keys.ts
import test from "node:test";
import assert from "node:assert/strict";
import * as v from "../handlers/index.ts";
import * as p from "../handlers/providers.ts";
import { leftoverList, leftoverWipe } from "../handlers/leftover-keys.ts";
import { ADMIN, AGENT, MAYA, SECRET, contractErrors, harness, refusedWith } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";

type Json = Record<string, unknown>;
type World = { shares?: string[]; envNames?: string[]; blind?: boolean };
let seq = 0;

function world(): Harness & { w: World } {
  const h = harness();
  const w: World = {};
  const call = h.ctx.call.bind(h.ctx);
  h.ctx.call = async (cap: string, input: unknown) => {
    if (cap === "access.shares_of") {
      if (w.blind) throw new Error("access is not answering");
      return { shares: [{ through: "owner", grant: { subject: { id: MAYA } } }, ...(w.shares ?? []).map((id) => ({ through: "direct", grant: { subject: { id } } }))] };
    }
    if (cap === "sites.list") return { sites: [{ siteId: "sit_1", name: "shop", folderId: "fld_1" }] };
    if (cap === "sites.env_list") return { entries: (w.envNames ?? []).map((vaultName) => ({ vaultName })) };
    return call(cap, input);
  };
  return Object.assign(h, { w });
}

const addKey = async (h: Harness): Promise<{ id: string; itemId: string }> =>
  ((await p.add(h.ctx, { providerKey: "anthropic", connection: "api_key", scope: "mine", apiKey: SECRET, idempotencyKey: `lk-${++seq}` } as never)) as { provider: { id: string; itemId: string } }).provider;
/** What removing did before it erased: the item to Trash, the account gone, the key still stored. */
const oldRemove = async (h: Harness, row: { id: string; itemId: string }): Promise<void> => {
  await v.itemDelete(h.ctx, { itemId: row.itemId });
  h.ctx.db.run(`UPDATE vault_provider SET "deleted_at" = ? WHERE "id" = ?`, h.ctx.now(), row.id);
};
const stored = (h: Harness, itemId: string): number => h.rows(`SELECT * FROM vault_secret WHERE "itemId" = ?`, itemId).length;
const listed = async (h: Harness): Promise<string[]> => (await leftoverList(h.ctx)).keys.map((k) => k.itemId);

test("an old leftover key is listed for its owner without its value, and listing wipes nothing", async () => {
  const h = world();
  const row = await addKey(h);
  await oldRemove(h, row);
  const out = await leftoverList(h.ctx);
  assert.deepEqual(out.keys.map((k) => k.itemId), [row.itemId]);
  assert.deepEqual(contractErrors("vault.leftover_keys.list", "out", out), []);
  assert.ok(!JSON.stringify(out).includes(SECRET));
  assert.equal(stored(h, row.itemId), 1);
  assert.deepEqual(await leftoverWipe(h.ctx, { itemIds: [row.itemId] }), { wiped: 1 });
  assert.equal(stored(h, row.itemId), 0);
  assert.deepEqual(await listed(h), []);
  h.cleanup();
});

test("a key that anything can still use is neither listed nor wiped", async () => {
  const used: [string, (h: Harness & { w: World }, row: { id: string; itemId: string }) => Promise<void> | void][] = [
    ["another account", (h, row) => { h.ctx.db.run(`INSERT INTO vault_provider ("id", "providerKey", "connection", "scope", "owner", "itemId", "spaceMayUse", "state", "createdAt", "deleted_at") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, "prv_other", "anthropic", "api_key", "mine", MAYA, row.itemId, 0, "ok", h.ctx.now(), null); }],
    ["a share", (h) => { h.w.shares = [ADMIN]; }],
    ["a site", (h, row) => { h.w.envNames = [String(h.rows(`SELECT "handle" FROM vault_meta WHERE "id" = ?`, row.itemId)[0]!.handle)]; }],
    ["brought back since", async (h, row) => { h.advance(1000); await v.itemRestore(h.ctx, { itemId: row.itemId }); await v.itemDelete(h.ctx, { itemId: row.itemId }); }],
    ["no answer about shares", (h) => { h.w.blind = true; }],
  ];
  for (const [what, use] of used) {
    const h = world();
    const row = await addKey(h);
    await oldRemove(h, row);
    await use(h, row);
    assert.deepEqual(await listed(h), [], what);
    assert.equal(await refusedWith(leftoverWipe(h.ctx, { itemIds: [row.itemId] })), "validation.precondition_failed", what);
    assert.equal(stored(h, row.itemId), 1, what);
    h.cleanup();
  }
});

test("one key in use refuses the whole wipe, and a live account's key is never taken", async () => {
  const h = world();
  const old = await addKey(h);
  await oldRemove(h, old);
  const current = await addKey(h);
  assert.equal(await refusedWith(leftoverWipe(h.ctx, { itemIds: [old.itemId, current.itemId] })), "validation.precondition_failed");
  assert.deepEqual([stored(h, old.itemId), stored(h, current.itemId)], [1, 1]);
  h.cleanup();
});

test("an agent cannot see or wipe the key, and neither can another person", async () => {
  const h = world();
  const row = await addKey(h);
  await oldRemove(h, row);
  h.actAs("agent", AGENT);
  assert.equal(await refusedWith(leftoverList(h.ctx)), "permission.no_grant");
  assert.equal(await refusedWith(leftoverWipe(h.ctx, { itemIds: [row.itemId] })), "permission.no_grant");
  h.actAs("person", ADMIN);
  h.grant(ADMIN, row.itemId, "manage");
  assert.deepEqual(await listed(h), []);
  assert.equal(await refusedWith(leftoverWipe(h.ctx, { itemIds: [row.itemId] })), "validation.precondition_failed");
  assert.equal(stored(h, row.itemId), 1);
  h.actAs("person", MAYA);
  assert.deepEqual(await listed(h), [row.itemId]);
  h.cleanup();
});
