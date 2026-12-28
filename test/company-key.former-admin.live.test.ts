// The company AI key after the person who set it is no longer an admin: every door that changes the key asks for the rights of today, not for who once set it.
// A booted Team Space with the real Vault and the real roles; the provider is a stand-in on this machine.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { boot, seededDir } from "./memory-live-kit.ts";
import { api, door, join, ok, SPACE_KEY, standIn } from "./member-key-kit.ts";

type Row = { id: string; itemId: string; name: string; spaceKey?: boolean; providerKey: string };

test("an admin who set the company key and lost the role can no longer change, share or remove it", async () => {
  const real = globalThis.fetch;
  globalThis.fetch = (async (u: RequestInfo | URL, i?: RequestInit) => {
    const to = u instanceof Request ? u.url : String(u);
    if (["127.0.0.1", "localhost"].includes(new URL(to).hostname)) return real(u, i);
    return new Headers(i?.headers).get("authorization") === `Bearer ${SPACE_KEY}`
      ? Response.json({ data: [{ id: "gpt-5" }] })
      : new Response("{}", { status: 401 });
  }) as typeof fetch;
  const dir = seededDir();
  const d = await boot(dir, standIn, undefined, { vault: undefined } as unknown as Parameters<typeof boot>[3]);
  try {
    await fetch(`${d.url}/local/vault/key/unlock`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${d.token}` },
      body: JSON.stringify({ key: Buffer.alloc(32, 3).toString("base64") }),
    });
    const ada = await join(d, "ada", undefined, "Admin");
    await door(d, ada.token, "unlock", ada.personKey);
    const rows = async (): Promise<Row[]> => (await ok(d, d.token, "providers.list")).providers as Row[];
    const providerKey = "openai";
    await ok(d, ada.token, "providers.space_key.set", { providerKey, apiKey: SPACE_KEY });
    const key = (await rows()).find((p) => p.spaceKey === true)!;
    const mine = (await ok(d, ada.token, "vault.folders.create", { name: "Ada", scope: "shared" })).folder as {
      id: string;
    };
    const roles = (await ok(d, d.token, "access.roles.list")).roles as { id: string; name: string }[];
    const subject = { kind: "person", id: ada.personId };
    const role = (name: string): string => roles.find((r) => r.name === name)!.id;
    await ok(d, d.token, "access.roles.assign", { subject, roleId: role("Member") });
    await ok(d, d.token, "access.roles.unassign", { subject, roleId: role("Admin") });
    assert.equal((await ok(d, ada.token, "providers.space_key.get")).mayManage, false);

    const item = { type: "vault_item", id: key.itemId };
    const tries: [string, Record<string, unknown>][] = [
      ["providers.set_space_use", { providerId: key.id, allow: false }],
      ["providers.test", { providerId: key.id }],
      ["providers.uses.set", { providerId: key.id, uses: { automations: true } }],
      ["providers.set_keeps_nothing", { providerId: key.id, keepsNothing: true }],
      ["providers.space_key.rename", { name: "Ada" }],
      ["providers.space_key.set", { providerKey, apiKey: SPACE_KEY, idempotencyKey: "fa-set" }],
      ["vault.item.reveal", { itemId: key.itemId }],
      ["vault.item.update", { itemId: key.itemId, name: "Ada" }],
      ["vault.item.update", { itemId: key.itemId, fieldsSet: [{ key: "api_key", value: "x-other", secret: true }] }],
      ["vault.item.rotate_field", { itemId: key.itemId, key: "api_key", value: "x-other" }],
      ["vault.item.move", { itemId: key.itemId, folderId: mine.id }],
      ["vault.share", { resource: item, subject, level: "manage", idempotencyKey: "fa-share" }],
      ["access.share", { resource: item, subject, level: "manage", idempotencyKey: "fa-share2" }],
      ["access.labels.set", { resource: item, label: "internal" }],
      ["vault.item.delete", { itemId: key.itemId }],
      ["providers.space_key.remove", {}],
      ["providers.remove", { providerId: key.id }],
    ];
    const through: string[] = [];
    for (const [cap, input] of tries) {
      const r = await api(d, ada.token, cap, input);
      if (r.status !== 403 && r.status !== 404) through.push(`${cap} ${r.status}`);
      assert.ok(!JSON.stringify(r.data).includes(SPACE_KEY), `${cap} shows the key`);
    }
    assert.deepEqual(through, []);
    const after = (await rows()).find((p) => p.spaceKey === true);
    assert.deepEqual([after?.id, after?.name], [key.id, key.name], "the company still runs on the same key");
    await ok(d, d.token, "providers.space_key.rename", { name: "Team key" });
    await ok(d, d.token, "providers.remove", { providerId: key.id });
    assert.equal((await ok(d, d.token, "providers.space_key.get")).set, false, "who manages today still removes it");
  } finally {
    await d.stop();
    globalThis.fetch = real;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
