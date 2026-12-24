// "The Space can use this key" means everyone (lead, 23 Dec 2026): the owner's own API key, switched on, pays for a colleague's chat too, while the owner is signed in or not. Switched off it is the
// owner's alone again. A colleague never sees the value.
import test from "node:test";
import assert from "node:assert/strict";
import { api, chatUse, ok, sha12, teamRig } from "./support/vault-matrix.ts";

test(
  "Team: the switch gives the owner's key to every colleague, and takes it back",
  { timeout: 60_000 },
  async () => {
    const rig = await teamRig({ froms: ["desktop"] });
    try {
      const owner = rig.people.owner!.tokens.desktop!;
      const member = rig.people.member!.tokens.desktop!;
      const value = "sk-or-mine-FAKE0123456789abcdef"; // secret-scan: fake
      const added = await ok(rig.d, owner, "providers.add", {
        providerKey: "openrouter",
        connection: "api_key",
        apiKey: value,
        scope: "mine",
        idempotencyKey: "su-1",
      });
      const { id, handle, itemId } = added.provider as { id: string; handle: string; itemId: string };
      const theirs = async (): Promise<string[]> =>
        ((await ok(rig.d, member, "providers.list", {})).providers as Array<{ id: string }>).map((p) => p.id);
      assert.deepEqual(await theirs(), [], "only me: a colleague is offered nothing");

      const on = await ok(rig.d, owner, "providers.set_space_use", { providerId: id, allow: true });
      assert.equal(on.provider.spaceMayUse, true);
      assert.equal(on.provider.handle, handle, "what already points at this account still finds it");
      assert.deepEqual(await theirs(), [id]);
      const turn = await chatUse(rig, member, handle);
      assert.equal(turn.got, sha12(value), JSON.stringify(turn));
      assert.equal((await chatUse(rig, owner, handle)).got, sha12(value), "the owner goes on using it");
      const shown = await api(rig.d, member, "vault.item.reveal", { itemId, field: "api_key" });
      assert.notEqual(shown.status, 200, "a colleague runs on it and never reads it");
      assert.doesNotMatch(JSON.stringify(shown), new RegExp(value));

      const off = await ok(rig.d, owner, "providers.set_space_use", { providerId: id, allow: false });
      assert.equal(off.provider.spaceMayUse, false);
      assert.equal(off.provider.scope, "mine");
      assert.deepEqual(await theirs(), []);
      assert.notEqual((await chatUse(rig, member, handle)).got, sha12(value), "taken back at once");
      assert.equal((await chatUse(rig, owner, handle)).got, sha12(value));
    } finally {
      await rig.stop();
    }
  },
);
