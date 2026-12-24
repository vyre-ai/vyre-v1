// The question an agent's share puts to a person names the key when that person may see it, and never names a key they may not.
import test from "node:test";
import assert from "node:assert/strict";
import { bootMailWorld, connectClaude, makeAgent, unlockVault, type MailWorld, type Person } from "./support/mail-world.ts";
import { standIn } from "./memory-live-kit.ts";

test("a share question names the key to a person who may see it, and to no one else", async () => {
  const w: MailWorld = await bootMailWorld({ kind: "team", engineOpenSession: standIn });
  try {
    await unlockVault(w);
    const account = await connectClaude(w);
    const ana = await w.join("ana");
    const bo = await w.join("bo");
    const key = async (who: Person, name: string, scope: string): Promise<string> => {
      const folder = await who.ok("vault.folders.create", { name: `${name} folder`, scope, idempotencyKey: `f${name}` });
      const item = await who.ok("vault.item.put", { idempotencyKey: `i${name}`, folderId: folder.folder.id, name, kind: "other", fields: [{ key: "k", value: "v", secret: true }] });
      return item.item.id;
    };
    const shared = await key(w.owner, "Shop_Key", "shared");
    const private_ = await key(bo, "Firing_Ana", "mine");
    const agentId = await makeAgent(w.owner, "Owner helper", account, w.owner);
    const ask = async (itemId: string, idempotencyKey: string): Promise<string> => {
      const threadId = (await w.owner.ok("chat.start", { kind: "chat", agentIds: [agentId] })).thread.threadId;
      const had = (await w.owner.ok("tasks.needs_you", {})).items.length;
      await w.owner.ok("chat.post", { threadId, body: `TOOL access_share ${JSON.stringify({ resource: { type: "vault_item", id: itemId }, subject: { kind: "person", id: bo.id }, level: "use", idempotencyKey })}`, mentions: [{ kind: "agent", id: agentId }] });
      let seen = "";
      for (let i = 0; i < 70; i++) {
        await w.d.hooks?.pump?.();
        const items = (await w.owner.ok("tasks.needs_you", {})).items;
        const messages = (await w.owner.ok("chat.messages.list", { threadId })).messages ?? [];
        seen = JSON.stringify([items, messages]);
        if (items.length > had || messages.some((m: { author?: { kind?: string }; body?: string }) => m.author?.kind === "agent" && m.body)) break;
        await new Promise((r) => setTimeout(r, 200));
      }
      return seen;
    };
    assert.match(await ask(shared, "z1"), /share the key Shop_Key with bo/);
    assert.doesNotMatch(await ask(private_, "z2"), /Firing_Ana/);
    assert.equal(JSON.stringify((await ana.ok("tasks.needs_you", {})).items).includes("Firing_Ana"), false);
  } finally { await w.stop(); }
});
