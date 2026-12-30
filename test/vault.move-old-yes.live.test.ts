// A yes given on a Vault item does not come back to life after the item has been in Mine: what was private is shared again only by a new yes.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { boot, seededDir } from "./memory-live-kit.ts";
import { api, door, join, ok, standIn } from "./member-key-kit.ts";

test("an item moved to Mine and back to a Shared folder is closed to whoever had it before", async () => {
  const dir = seededDir();
  const d = await boot(dir, standIn, undefined, { vault: undefined } as unknown as Parameters<typeof boot>[3]);
  try {
    await fetch(`${d.url}/local/vault/key/unlock`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${d.token}` },
      body: JSON.stringify({ key: Buffer.alloc(32, 3).toString("base64") }),
    });
    const ben = await join(d, "ben", undefined, "Member");
    await door(d, ben.token, "unlock", ben.personKey);
    const folder = async (name: string, scope: string): Promise<string> =>
      ((await ok(d, d.token, "vault.folders.create", { name, scope })).folder as { id: string }).id;
    const shared = await folder("Team", "shared");
    const mine = await folder("Only me", "mine");
    const made = await ok(d, d.token, "vault.item.put", {
      folderId: shared,
      name: "Mail",
      kind: "api_key",
      fields: [{ key: "api_key", value: "sk-old-yes-12345", secret: true }],
    });
    const itemId = (made.item as { id: string }).id;
    const resource = { type: "vault_item", id: itemId };
    const subject = { kind: "person", id: ben.personId };
    // every member may edit what is in a Shared folder. The yes gives Ben more: manage, shown by deciding who else has it
    let n = 0;
    const manages = async (): Promise<boolean> => {
      const r = await api(d, ben.token, "vault.share", {
        resource,
        subject: { kind: "agent", id: "agt_scout" },
        level: "use",
        idempotencyKey: `oy-ben-${++n}`,
      });
      return r.status === 200;
    };
    assert.equal(await manages(), false, "a member alone may not share it");
    await ok(d, d.token, "vault.share", { resource, subject, level: "manage", idempotencyKey: "oy-1" });
    assert.equal(await manages(), true, "with the yes they may");

    await ok(d, d.token, "vault.item.move", { itemId, folderId: mine });
    assert.equal((await api(d, ben.token, "vault.item.get", { itemId })).status >= 400, true, "Mine is private");
    await ok(d, d.token, "vault.item.move", { itemId, folderId: shared });
    assert.equal(await manages(), false, "the yes from before Mine counts again");

    await ok(d, d.token, "vault.share", { resource, subject, level: "manage", idempotencyKey: "oy-2" });
    assert.equal(await manages(), true, "a new yes gives it again");
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
