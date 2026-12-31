// Ticket 751, on a real server: a key left stored by an AI account removed earlier is listed for its owner alone, survives looking, and is wiped only by the owner's own press.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { bootReach, type Reach } from "./support/reach-kit.ts";

let r: Reach;
before(async () => { r = await bootReach(); });
after(async () => { await r?.stop(); });

const KEY = "sk-ant-api03-not.a.real.key.only.for.this.test-58fd";

test("an old leftover key is listed for its owner and wiped by their press; a member sees none and wipes none", async () => {
  const account = (await r.must("owner", "providers.add", { providerKey: "anthropic", connection: "api_key", scope: "mine", apiKey: KEY, name: "Old Claude" })).provider;
  // removing used to leave the key stored: the item to Trash, the account marked gone
  await r.must("owner", "vault.item.delete", { itemId: account.itemId });
  const db = new DatabaseSync(r.d.paths.modules);
  const stored = (): number => db.prepare(`SELECT "itemId" FROM vault_secret WHERE "itemId" = ?`).all(account.itemId).length;
  try {
    db.prepare(`UPDATE vault_provider SET "deleted_at" = ? WHERE "id" = ?`).run(Date.now(), account.id);
    assert.deepEqual((await r.must("owner", "vault.leftover_keys.list", {})).keys.map((k: { itemId: string }) => k.itemId), [account.itemId]);
    assert.deepEqual((await r.must("member", "vault.leftover_keys.list", {})).keys, []);
    assert.notEqual((await r.as("member", "vault.leftover_keys.wipe", { itemIds: [account.itemId] })).status, 200);
    assert.equal(stored(), 1);
    assert.equal((await r.must("owner", "vault.leftover_keys.wipe", { itemIds: [account.itemId] })).wiped, 1);
    assert.equal(stored(), 0);
  } finally {
    db.close();
  }
});
