// A key a person takes back from an agent stops at once, also when the agent only tries out a connection on a website already allowed for it (guard, 29 Dec 2026).
import test from "node:test";
import assert from "node:assert/strict";
import { boot, seededDir, stop } from "./support/eco-live.ts";

const OWNER = "tok-owner";
const AGENT = "tok-agent";
const SECRET = "fake_takenback_key_42"; // secret-scan: fake

test("an agent may not try a connection with a key that was taken back (approved host or not)", async () => {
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
      if (t === OWNER) return { space: "spc_core", principal: { kind: "person", id: "usr_olivia" }, device: "tb" };
      if (t === AGENT) return { space: "spc_core", principal: { kind: "agent", id: "agt_scout" }, actingFor: "usr_olivia", device: "tb" };
      return null;
    },
  });
  let n = 0;
  const post = async (who: string, cap: string, body: Record<string, unknown>) => {
    const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${who}` },
      body: JSON.stringify({ idempotencyKey: `tb-${++n}`, ...body }),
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
    const given = (await ok("vault.item.put", { folderId, name: "Givenkey", kind: "api_key", fields: [{ key: "api_key", value: SECRET }] })).item as { id: string };
    const subject = { kind: "agent", id: "agt_scout" };
    await ok("vault.share", { resource: { type: "vault_item", id: given.id }, subject, level: "use" });
    await ok("automations.key_hosts.allow", { vaultItemId: given.id, host: "api.good.example" });
    const tryRead = () =>
      post(AGENT, "automations.try_read", { method: "GET", path: "/v1/x", domains: ["api.good.example"], header: "X-Api-Key", vaultItemId: given.id });

    // 1. While the agent HAS the key, the try works and the key goes out.
    const before = await tryRead();
    assert.equal(before.status, 200, before.text);
    assert.equal(sent.length, 1, "the given key goes out while held");

    // 2. The person takes the key back. The host stays approved.
    await ok("vault.unshare", { resource: { type: "vault_item", id: given.id }, subject });

    // 3. The agent tries the SAME connection, SAME still-approved host. Must be refused, no key out.
    const after = await tryRead();
    assert.equal(after.status, 403, `after revoke must be refused: ${after.text}`);
    assert.match(after.text, /may not use that Vault item/);
    assert.equal(sent.length, 1, "no key went out after it was taken back");
    assert.ok(!after.text.includes(SECRET), "the secret never appears in the refusal");
  } finally {
    await stop(d);
  }
});
