// Nobody gives an agent a key through its settings that they could not share from the Vault (31 Dec 2026).
import test from "node:test";
import assert from "node:assert/strict";
import { bootHour, twoMembers } from "./support/member-hour.ts";


test("a member cannot give their own agent a key that is not theirs to share", async () => {
  const h = await bootHour("keys-member");
  try {
    const member = (await twoMembers(h)).a;
    const folderId = ((await h.owner.call("vault.folders.create", { name: "Keys", scope: "shared", idempotencyKey: "m1" })) as Record<string, Record<string, unknown>>).folder.id as string;
    const key = ((await h.owner.call("vault.item.put", { folderId, name: "Ownerkey", kind: "api_key", fields: [{ key: "api_key", value: "fake_member_key_5" }], idempotencyKey: "m2" })) as Record<string, Record<string, unknown>>).item.id as string; // secret-scan: fake
    const agentId = ((await member.call("agents.create", { name: "Ben helper", idempotencyKey: "m3" })) as Record<string, Record<string, unknown>>).agent.agentId as string;
    let n = 3;
    const set = (vaultKeys: string[]) => member.attempt("agents.update", { agentId, patch: { vaultKeys }, idempotencyKey: `m${++n}` });
    const listed = async () => ((await member.call("agents.get", { agentId })) as Record<string, Record<string, unknown>>).agent.vaultKeys as string[];
    const unseen = await set(["Ownerkey"]);
    assert.deepEqual(await listed(), [], JSON.stringify(unseen));
    // seeing it and using it is still not sharing it
    await h.owner.call("vault.share", { resource: { type: "vault_item", id: key }, subject: { kind: "person", id: member.personId }, level: "use", idempotencyKey: "m20" });
    const used = await set(["Ownerkey"]);
    assert.deepEqual(await listed(), [], JSON.stringify(used));
  } finally {
    await h.stop();
  }
});
