// On a booted daemon, an agent and a chat that use an AI account are named by providers.list under that account.
import test from "node:test";
import assert from "node:assert/strict";
import { ok } from "./member-key-kit.ts";
import { boot, seededDir, standIn } from "./memory-live-kit.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";

interface ProviderRow {
  id: string;
  handle?: string;
  agentsUsing: string[];
  chatsUsing: string[] | null;
}

const unlock = async (d: Daemon): Promise<void> => {
  const r = await fetch(`${d.url}/local/vault/key/unlock`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${d.token}` },
    body: JSON.stringify({ key: Buffer.alloc(32, 3).toString("base64") }),
  });
  assert.equal(r.status, 204);
};

test("providers.list names the agent and the chat that use an account", { timeout: 60_000 }, async () => {
  const dir = seededDir();
  const d = await boot(dir, standIn);
  try {
    await unlock(d);
    const folder = (await ok(d, d.token, "vault.folders.create", { name: "AI accounts", scope: "shared" })).folder.id as string;
    const added = await ok(d, d.token, "providers.add", {
      providerKey: "anthropic",
      connection: "api_key",
      apiKey: "sk-ant-" + "api03-TEAMkey0123456789abcdefXYZ", // secret-scan: fake
      name: "Team AI",
      scope: "shared",
      folderId: folder,
    });
    const provider = added.provider as ProviderRow;
    assert.ok(provider.handle, JSON.stringify(provider));
    const handle = provider.handle as string;
    const agentId = (await ok(d, d.token, "agents.create", { name: "Dex", role: "Help me." })).agent.agentId as string;
    await ok(d, d.token, "agents.update", { agentId, patch: { accountPolicy: "key", accountKey: handle } });
    const threadId = (await ok(d, d.token, "chat.start", { kind: "chat", agentIds: [agentId] })).thread.threadId as string;
    await ok(d, d.token, "threads.agent.configure", { threadId, agentId, accountRef: handle });
    const listed = (await ok(d, d.token, "providers.list")).providers as ProviderRow[];
    const row = listed.find((p) => p.id === provider.id);
    assert.ok(row, JSON.stringify(listed));
    assert.ok(row.agentsUsing.includes(agentId), `the agent is named: ${JSON.stringify(row)}`);
    assert.ok(row.chatsUsing?.includes(threadId), `the chat is named: ${JSON.stringify(row)}`);
  } finally {
    await d.stop();
  }
});
