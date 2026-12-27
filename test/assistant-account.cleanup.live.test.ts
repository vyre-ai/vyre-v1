// Before 27 Dec 2026 a colleague could pick the model and the AI account somebody else's own Assistant answers with in a shared chat. After the update those picks are gone, also from copies of such a chat; what its
// own person picked stays.
// On a booted daemon, over HTTP, with a stand-in model that says whose account it ran on. The old picks are made through the real requests, while the agent is still everybody's; then it becomes somebody's own.
import test from "node:test";
import assert from "node:assert/strict";
import { api, connectClaude, join, ok, standIn } from "./member-key-kit.ts";
import { boot, hostLog, seededDir, waitFor } from "./memory-live-kit.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";

const FLAG = "others_account_picks_v1";
const done = (d: Daemon): boolean => d.db!.all("SELECT 1 AS x FROM chat_cleanup_done WHERE name = ?", FLAG).length > 0;

/** What the agent answers to these words: which account paid. */
const paid = async (d: Daemon, threadId: string, agentId: string, body: string): Promise<string> => {
  await ok(d, d.token, "chat.post", { threadId, body, mentions: [{ kind: "agent", id: agentId }] });
  return waitFor(
    async () => {
      await d.hooks?.pump?.();
      const ms = (await api(d, d.token, "chat.messages.list", { threadId })).data.messages as Array<{ author?: { kind?: string }; body?: string }>;
      const at = ms.findIndex((m) => m.body === body);
      return ms.slice(at + 1).find((m) => m.author?.kind === "agent" && (m.body ?? "").startsWith("ran for"))?.body ?? null;
    },
    40_000,
    () => hostLog(d),
  );
};
const unlock = async (d: Daemon): Promise<void> => {
  const r = await fetch(`${d.url}/local/vault/key/unlock`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${d.token}` }, body: JSON.stringify({ key: Buffer.alloc(32, 3).toString("base64") }) });
  assert.equal(r.status, 204);
};
const GPT = { model: "gpt-4o-mini", provider: "openai" };
const OTHER = { model: "gpt-4o", provider: "openai" };

test("after the update, what a colleague picked for somebody else's Assistant is gone, also from copies; its own person's pick still counts", async () => {
  const dir = seededDir();
  let d = await boot(dir, standIn);
  try {
    await unlock(d);
    const mia = await join(d, "mia");
    const own = await connectClaude(d, d.token, "Own");
    const folder = (await ok(d, d.token, "vault.folders.create", { name: "AI accounts", scope: "shared" })).folder.id as string;
    await ok(d, d.token, "providers.add", { providerKey: "anthropic", connection: "api_key", apiKey: "sk-ant-api03-TEAMkey0123456789abcdefXYZ", name: "Team AI", scope: "shared", folderId: folder }); // secret-scan: fake
    const all = (await ok(d, d.token, "engine.accounts.list")).accounts as Array<{ ref: string }>;
    const team = all.map((a) => a.ref).find((r) => r !== own)!;
    assert.ok(team, JSON.stringify(all));
    const agentId = (await ok(d, d.token, "agents.create", { name: "Pip", role: "Help me." })).agent.agentId as string;
    const chat = async (): Promise<string> => {
      const id = (await ok(d, d.token, "chat.start", { kind: "chat", agentIds: [agentId] })).thread.threadId as string;
      await ok(d, d.token, "threads.members.add", { threadId: id, personId: mia.personId });
      return id;
    };
    const [both, switched, accountOnly, mine, modelOnly, effortAfter] = [await chat(), await chat(), await chat(), await chat(), await chat(), await chat()];
    await ok(d, mia.token, "engine.set_model", { threadId: both, agentId, ...GPT, accountRef: team });
    await ok(d, mia.token, "engine.switch", { threadId: switched, agentId, driver: "openai", ...GPT, accountRef: team });
    await ok(d, mia.token, "threads.agent.configure", { threadId: accountOnly, agentId, accountRef: team });
    await ok(d, d.token, "engine.set_model", { threadId: mine, agentId, ...GPT, accountRef: team });
    await ok(d, mia.token, "engine.set_model", { threadId: modelOnly, agentId, ...GPT });
    await ok(d, mia.token, "engine.set_model", { threadId: effortAfter, agentId, ...GPT, accountRef: team });
    await ok(d, d.token, "engine.set_model", { threadId: effortAfter, agentId, effort: "high" });
    await ok(d, mia.token, "engine.set_model", { threadId: mine, agentId, effort: "low" });
    const fork = async (): Promise<string> => {
      const m = (await ok(d, d.token, "chat.post", { threadId: both, body: "a line" })).message;
      return (await ok(d, d.token, "chat.fork", { threadId: both, messageId: m.messageId ?? m.id })).thread.threadId as string;
    };
    const [copy, copyEffort, copyModel] = [await fork(), await fork(), await fork()];
    await ok(d, d.token, "engine.set_model", { threadId: copyEffort, agentId, effort: "high" });
    await ok(d, d.token, "engine.set_model", { threadId: copyModel, agentId, ...OTHER });
    d.db!.run("UPDATE agents_agent SET kind = ? WHERE id = ?", "assistant", agentId);
    /** model and account as they count for the next answer: the engine's own first, then the chat's */
    const has = (t: string): unknown[] => {
      const e = d.db!.all("SELECT model, account_ref AS ref FROM engine_agent_state WHERE thread_id = ? AND agent_id = ?", t, agentId)[0] ?? {};
      const c = d.db!.all("SELECT model, accountRef AS ref FROM chat_thread_agent WHERE thread = ? AND agentId = ?", t, agentId)[0]!;
      return [e["model"] ?? c["model"], e["ref"] ?? c["ref"]];
    };
    const T = { both, switched, accountOnly, copy, mine, modelOnly, effortAfter, copyEffort, copyModel };
    const now = (): object => Object.fromEntries(Object.entries(T).map(([k, t]) => [k, has(t)]));
    // as on a server that has not had this update yet
    d.db!.run("CREATE TABLE IF NOT EXISTS chat_cleanup_done (name TEXT PRIMARY KEY, at INTEGER NOT NULL, closed INTEGER NOT NULL)");
    d.db!.run("DELETE FROM chat_cleanup_done WHERE name = ?", FLAG);
    const old = [GPT.model, team];
    assert.deepEqual(now(), { both: old, switched: old, accountOnly: [null, team], copy: old, mine: old, modelOnly: [GPT.model, null], effortAfter: old, copyEffort: old, copyModel: [OTHER.model, team] });
    assert.ok((await paid(d, accountOnly, agentId, "Who pays now?")).endsWith(` ${team}`), "the old pick really pays");

    await d.stop();
    d = await boot(dir, standIn);
    await unlock(d);
    await d.hooks!.runPeriodic("chat.others_picks");
    assert.ok(done(d));
    const none = [null, null];
    assert.deepEqual(now(), { both: none, switched: none, accountOnly: none, copy: none, mine: old, modelOnly: none, effortAfter: none, copyEffort: none, copyModel: [OTHER.model, null] });
    for (const t of [both, switched, accountOnly, copy, modelOnly, effortAfter, copyEffort]) {
      const after = await paid(d, t, agentId, "Who pays after the update?");
      assert.ok(after.endsWith(` ${own}`), `her pick is gone, so its person's own account pays: ${after}, not ${own}`);
    }
  } finally {
    await d.stop();
  }
});
