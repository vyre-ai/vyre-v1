// Whoever says yes to something that runs as someone else gets only that it was done, never what it returned: a member exporting their own keys must not hand the link to the admin who approves it.
import test from "node:test";
import assert from "node:assert/strict";
import { modelled, ok } from "./support/model-space.ts";
import { person } from "./support/limit-people.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

for (const [cap, mine] of [["vault.items.export_mine", true], ["vault.export_env", false]] as const)
  test(`${cap}: the owner who says yes is told it was done and gets no link`, { timeout: 300_000 }, async () =>
    modelled(async (d, owner) => {
      const member = await person(d, owner, mine ? "Member" : "Admin", "noah", "Noah");
      const folderId = (await ok(d, member.token, "vault.folders.create", { name: "Own keys", scope: "mine" })).folder.id;
      await ok(d, member.token, "vault.item.put", { folderId, name: "Own key", kind: "other", fields: [{ key: "k", value: "members-own-value", secret: true }] });
      const cards = async (): Promise<Any[]> => ((await ok(d, owner.token, "tasks.list", { scope: "all", limit: 200 })).tasks as Any[]).filter((t) => t.kind === "approve" && t.state === "awaiting_approval");
      const asked = await member.call(cap, mine ? { expiresIn: "1d" } : { folderId, expiresIn: "1d" });
      const made = await cards();
      assert.equal(made.length, 1, `one card: ${JSON.stringify(asked).slice(0, 300)}`);
      const pressed = await ok(d, owner.token, "tasks.act", { taskId: made[0].id, action: "approve" }) as Any;
      assert.equal(pressed.result.released, true, `it was done: ${JSON.stringify(pressed.result).slice(0, 300)}`);
      assert.doesNotMatch(JSON.stringify(pressed), /\/exports\/|token=|members-own-value/, "no link in the answer the owner gets");
    }),
  );
