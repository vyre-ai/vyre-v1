// A key named in an agent's settings is a key the agent was given, and the page lists exactly those (31 Dec 2026).
import test from "node:test";
import assert from "node:assert/strict";
import { boot, seededDir, stop } from "./support/eco-live.ts";

const OWNER = "tok-owner";
const AGENT = "tok-agent";
const SECRET = "fake_settings_key_77"; // secret-scan: fake

test("adding a key in an agent's settings gives it, taking it out takes it back", async () => {
  let agentId = "agt_scout";
  const d = await boot(seededDir(), (async () => null) as never, {
    vault: undefined,
    seams: {
      vaultSinks: { env: () => undefined },
      drivers: {
        setDocumentNetwork: () => ({
          lookup: async () => ["93.184.216.34"],
          fetch: async () => {
            throw new Error("the pinned connect is used");
          },
          connect: async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }),
        }),
      },
    },
    session: (h: Record<string, string | undefined>) => {
      const t = String(h["authorization"] ?? "").replace(/^Bearer /, "");
      if (t === OWNER) return { space: "spc_core", principal: { kind: "person", id: "usr_olivia" }, device: "tb" };
      if (t === AGENT) return { space: "spc_core", principal: { kind: "agent", id: agentId }, actingFor: "usr_olivia", device: "tb" };
      return null;
    },
  });
  let n = 0;
  const post = async (who: string, cap: string, body: Record<string, unknown>) => {
    const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${who}` },
      body: JSON.stringify({ idempotencyKey: `sk-${++n}`, ...body }),
    });
    const text = await r.text();
    return { status: r.status, text, data: ((JSON.parse(text) as { data?: unknown }).data ?? {}) as Record<string, Record<string, unknown>> };
  };
  const ok = async (cap: string, body: Record<string, unknown>) => {
    const r = await post(OWNER, cap, body);
    assert.equal(r.status, 200, `${cap}: ${r.text}`);
    return r.data;
  };
  try {
    const folderId = (await ok("vault.folders.create", { name: "Keys", scope: "shared" })).folder.id as string;
    const key = (await ok("vault.item.put", { folderId, name: "Lawkey", kind: "api_key", fields: [{ key: "api_key", value: SECRET }] })).item as { id: string };
    agentId = (await ok("agents.create", { name: "Intake" })).agent.agentId as string;
    await ok("automations.key_hosts.allow", { vaultItemId: key.id, host: "api.good.example" });
    const use = () => post(AGENT, "automations.try_read", { method: "GET", path: "/v1/x", domains: ["api.good.example"], header: "X-Api-Key", vaultItemId: key.id });
    const listed = async () => (await ok("agents.get", { agentId })).agent.vaultKeys as string[];
    const set = (vaultKeys: string[]) => post(OWNER, "agents.update", { agentId, patch: { vaultKeys } });

    assert.deepEqual(await listed(), []);
    assert.notEqual((await use()).status, 200, "a new agent has no key");

    assert.notEqual((await set(["Nosuchkey"])).status, 200, "a key that does not exist is refused");
    assert.deepEqual(await listed(), []);

    const added = await set(["Lawkey"]);
    assert.equal(added.status, 200, added.text);
    assert.deepEqual(await listed(), ["Lawkey"]);
    const used = await use();
    assert.equal(used.status, 200, used.text);

    // the agent cannot take a key away from itself, or give itself one, through its own settings
    const own = await post(AGENT, "agents.update", { agentId, patch: { vaultKeys: [] } });
    assert.deepEqual(await listed(), ["Lawkey"], own.text);

    const gone = await set([]);
    assert.equal(gone.status, 200, gone.text);
    assert.deepEqual(await listed(), []);
    assert.notEqual((await use()).status, 200, "the key was taken back");
    const self = await post(AGENT, "agents.update", { agentId, patch: { vaultKeys: ["Lawkey"] } });
    assert.deepEqual(await listed(), [], self.text);

    // given from the Vault: the agent's page says so too, one list
    await ok("vault.share", { resource: { type: "vault_item", id: key.id }, subject: { kind: "agent", id: agentId }, level: "use" });
    assert.deepEqual(await listed(), ["Lawkey"]);

    // held through its folder too: the settings cannot take that away, and they say so instead of claiming they did
    await ok("vault.share", { resource: { type: "vault_folder", id: folderId }, subject: { kind: "agent", id: agentId }, level: "use" });
    const kept = await set([]);
    assert.notEqual(kept.status, 200, kept.text);
    assert.match(kept.text, /folder/);
    assert.deepEqual(await listed(), ["Lawkey"]);
  } finally {
    await stop(d);
  }
});
