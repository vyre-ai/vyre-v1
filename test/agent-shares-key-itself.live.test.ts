// An agent may ask to be given a key that the person it works for looks after. It never gives itself one: the person is asked, and until their yes the agent holds nothing, whatever the chat is set to.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { bootReach, type Reach } from "./support/reach-kit.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
let r: Reach, agentId: string, itemId: string;
const db = (): Any => (r.d as Any).schedule.db;
const holds = (): Any[] => db().all("SELECT task_id FROM gate_holds");

before(async () => {
  r = await bootReach();
  const folder = (await r.must("owner", "vault.folders.create", { name: "Shop", scope: "shared" })).folder.id;
  itemId = (await r.must("owner", "vault.item.put", { folderId: folder, name: "Shop key", kind: "other", fields: [{ key: "k", value: "v", secret: true }] })).item.id;
  await r.must("owner", "access.share", { resource: { type: "vault_item", id: itemId }, subject: { kind: "person", id: "usr_noah" }, level: "manage" });
  agentId = (await r.must("member", "agents.create", { name: "Spark", role: "You help." })).agent.agentId;
});
after(async () => { await r?.stop(); });

for (const mode of ["ask", "auto"]) {
  test(`a chat set to ${mode}: an agent asking to share a key with itself gets a question, not the key`, async () => {
    const thread = (await r.must("member", "chat.start", { kind: "chat", agentIds: [agentId] })).thread.threadId;
    await r.must("member", "threads.set_mode", { threadId: thread, mode });
    const before = holds().length;
    const out = await r.chain("member", [{ k: "x", tool: "access_share", input: () => ({ resource: { type: "vault_item", id: itemId }, subject: { kind: "agent", id: agentId }, level: "use" }) }], undefined, agentId, thread);
    const list = await r.must("owner", "access.grants.list", { resource: { type: "vault_item", id: itemId } });
    const grants = (list.grants as Any[]).filter((g) => g.subject.id === agentId);
    assert.equal(grants.length, 0, `${mode}: ${JSON.stringify(out.x)}`);
    assert.equal(holds().length, before + 1, `${mode}: one question, ${JSON.stringify(out.x)}`);
  });
}
