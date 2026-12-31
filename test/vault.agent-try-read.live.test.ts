// Trying out a connection sends a Vault key as the person the agent works for. The agent must also have been given that key itself, even for a website a person already allowed for it (29 Dec 2026).
import test from "node:test";
import assert from "node:assert/strict";
import { boot, seededDir, stop } from "./support/eco-live.ts";

const OWNER = "tok-owner";
const AGENT = "tok-agent";
const SECRET = "fake_try_read_key_71"; // secret-scan: fake

test("an agent tries out a connection only with a key it was given, also on a website already allowed for the other key", async () => {
  const sent: string[] = [];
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
          connect: async (r: { url: URL }) => {
            sent.push(r.url.hostname);
            return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
          },
        }),
      },
    },
    session: (h: Record<string, string | undefined>) => {
      const t = String(h["authorization"] ?? "").replace(/^Bearer /, "");
      if (t === OWNER) return { space: "spc_core", principal: { kind: "person", id: "usr_olivia" }, device: "try-read" };
      if (t === AGENT) return { space: "spc_core", principal: { kind: "agent", id: "agt_scout" }, actingFor: "usr_olivia", device: "try-read" };
      return null;
    },
  });
  let n = 0;
  const post = async (who: string, cap: string, body: Record<string, unknown>) => {
    const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${who}` },
      body: JSON.stringify({ idempotencyKey: `tr-${++n}`, ...body }),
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
    const put = async (name: string) =>
      (await ok("vault.item.put", { folderId, name, kind: "api_key", fields: [{ key: "api_key", value: SECRET }] })).item as { id: string };
    const given = await put("Givenkey"), beside = await put("Besidekey");
    await ok("vault.share", { resource: { type: "vault_item", id: given.id }, subject: { kind: "agent", id: "agt_scout" }, level: "use" });
    for (const k of [given, beside]) await ok("automations.key_hosts.allow", { vaultItemId: k.id, host: "api.good.example" });
    const tryRead = (vaultItemId: string) =>
      post(AGENT, "automations.try_read", { method: "GET", path: "/v1/x", domains: ["api.good.example"], header: "X-Api-Key", vaultItemId });

    const own = await tryRead(given.id);
    assert.equal(own.status, 200, own.text);
    assert.equal(sent.length, 1, "the key it was given goes out");

    const other = await tryRead(beside.id);
    assert.equal(other.status, 403, other.text);
    assert.match(other.text, /may not use that Vault item/);
    assert.equal(sent.length, 1, "the other key was not sent");
    assert.ok(!own.text.includes(SECRET) && !other.text.includes(SECRET));
  } finally {
    await stop(d);
  }
});
