// A member and the company's AI key, on a booted Team Space with the real Vault and the real list of accounts: what Vyre offers her for an automation she can also save, and it pays for the run.
// A company key kept for chats only, and another member's own key, are refused.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { wipe } from "../client/src/crypto/keys.ts";
import { boot, seededDir } from "./memory-live-kit.ts";
import { SPACE_KEY, api, connectClaude, door, join, ok, standIn, vendor } from "./member-key-kit.ts";

type Offer = { ref: string; mine: boolean; usable?: boolean };

test("Team server: a member saves the company AI key she is offered for an automation and it pays; a key for chats only and a colleague's key are refused", async () => {
  const stub = await vendor();
  const dir = seededDir();
  const d = await boot(dir, standIn, undefined, { vault: undefined } as unknown as NonNullable<
    Parameters<typeof boot>[3]
  >);
  try {
    const unlocked = await fetch(`${d.url}/local/vault/key/unlock`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${d.token}` },
      body: JSON.stringify({ key: Buffer.alloc(32, 3).toString("base64") }),
    });
    assert.equal(unlocked.status, 204);
    const own = await ok(d, d.token, "providers.custom_add", {
      name: "Stub Go",
      baseUrl: stub.base,
      apiKey: SPACE_KEY,
      scope: "mine",
    });
    await ok(d, d.token, "providers.space_key.set", { providerKey: own.endpoint.key, apiKey: SPACE_KEY });
    const company = (
      (await ok(d, d.token, "providers.list")).providers as { id: string; handle: string; spaceKey?: boolean }[]
    ).find((p) => p.spaceKey)!;

    const rhoda = await join(d, "rhoda");
    const sara = await join(d, "sara");
    assert.equal((await door(d, rhoda.token, "unlock", rhoda.personKey)).status, 204);
    assert.equal((await door(d, sara.token, "unlock", sara.personKey)).status, 204);
    const saras = await connectClaude(d, sara.token, "Sara own");

    const offers = async (): Promise<Offer[]> =>
      (await ok(d, rhoda.token, "engine.accounts.list", { place: "automation" })).accounts as Offer[];
    const save = (name: string, keyId: string) =>
      api(d, rhoda.token, "automations.create", {
        idempotencyKey: name,
        name,
        definition: {
          triggers: [{ key: "manual" }],
          nodes: [{ id: "n1", key: "ai", input: { prompt: "Sum up the week." }, ai: { keyId } }],
          start: ["n1"],
        },
      });

    assert.equal(
      (await offers()).find((a) => a.ref === company.handle)?.usable,
      true,
      "she is offered the company key",
    );
    const inVault = (await ok(d, rhoda.token, "vault.items.list", { limit: 500 })).items as { handle: string }[];
    assert.ok(!inVault.some((i) => i.handle === company.handle), "and holds nothing on it in the Vault");
    const made = await save("weekly", company.handle);
    assert.equal(made.status, 200, JSON.stringify(made.data));
    const automationId = made.data.automation.id as string;
    await ok(d, rhoda.token, "automations.set_enabled", { automationId, enabled: true });
    const { runId } = await ok(d, rhoda.token, "automations.run", { automationId });
    let status = "";
    for (let i = 0; i < 200 && !["succeeded", "failed", "cancelled", "waiting"].includes(status); i++) {
      await d.hooks?.pump?.();
      status = (await ok(d, rhoda.token, "runs.get", { runId })).run.status as string;
      await new Promise((r) => setTimeout(r, 100));
    }
    const io = await ok(d, rhoda.token, "runs.step_io", { runId, step: "n1" });
    assert.deepEqual([status, io.output?.keyUsed], ["succeeded", company.handle], JSON.stringify(io));

    const colleague = await save("colleague", saras);
    assert.equal(colleague.status, 403, `a colleague's own key: ${JSON.stringify(colleague.data)}`);

    await ok(d, d.token, "providers.uses.set", { providerId: company.id, uses: { teamChats: { who: "everyone" } } });
    assert.notEqual((await offers()).find((a) => a.ref === company.handle)?.usable, true, "no longer offered");
    const chatsOnly = await save("chats-only", company.handle);
    assert.equal(chatsOnly.status, 403, `a key kept for chats: ${JSON.stringify(chatsOnly.data)}`);
    wipe(rhoda.personKey);
    wipe(sara.personKey);
  } finally {
    await d.stop();
    await stub.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
