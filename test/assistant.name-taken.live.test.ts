// A new member makes their first agent while a removed member's agent folder of the same name is there again (#936, Larkin 30 Nov 2026: the folder's delete waited for an approval, the new member got no agent and nobody was told).
// A real server-role daemon: Aina joins and makes her agent, she is removed (its folder goes to the trash) and the owner makes a folder of that name where it was. A second Aina joins and wants an agent of that name too.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { bootHour, invite, join } from "./support/member-hour.ts";
import type { Hour, Person } from "./support/member-hour.ts";
import { ownAgent } from "../fixtures/own-agent.ts";

let h: Hour;
before(async () => {
  h = await bootHour("assistant-name");
});
after(async () => {
  await h?.stop();
});

const mine = async (p: Person): Promise<Array<{ name: string; role?: string; ownerId: string }>> =>
  (
    (await p.call("agents.list", { section: "personal", limit: 100 })) as {
      agents: Array<{ name: string; role?: string; ownerId: string }>;
    }
  ).agents.filter((a) => a.ownerId === p.personId);

test(
  "a second member with the same first name is told her agent's name is taken by a folder, and gets her agent with another name",
  { timeout: 240_000 },
  async () => {
    const first = h.person("Aina", "aina1", "aina1@firm.test", "aina horse battery staple 9");
    await join(h, first, await invite(h, first.email), { device: "web" });
    await ownAgent((cap, input) => first.call(cap, input));
    await h.d.hooks?.pump?.();
    const had = await mine(first);
    assert.equal(had.length, 1, "the first Aina has her agent");
    const named = async (): Promise<Array<{ id: string; name: string }>> =>
      ((await h.owner.call("files.folder.search", { q: had[0]!.name, scope: "folders", limit: 50 })) as { folders: Array<{ id: string; name: string }> })
        .folders.filter((f) => f.name === had[0]!.name);
    const folder = h.d.db!.all("SELECT id FROM files_folder WHERE name = ?", had[0]!.name) as Array<{ id: string }>;
    assert.equal(folder.length, 1, "her agent has its folder");
    await h.owner.call("members.remove", { personId: first.personId, plan: [], reason: "left the firm" });
    await h.d.hooks?.pump?.();
    assert.deepEqual(await named(), [], "her agent's folder went with her, without a second question");
    // it stays private: nobody else brings it back from the Trash
    await assert.rejects(h.owner.call("files.folder.restore", { folderId: folder[0]!.id }), /no folder by that name/);
    // the owner makes a folder of that name where it was: the name is taken in Files again
    const was = h.d.db!.all("SELECT parent_id FROM files_folder WHERE id = ?", folder[0]!.id)[0] as { parent_id: string };
    await h.owner.call("files.folder.create", { parentId: was.parent_id, name: had[0]!.name, idempotencyKey: "taken-1" });
    assert.equal((await named()).length, 1, "the name is taken");
    const second = h.person("Aina", "aina2", "aina2@firm.test", "aina horse battery staple 8");
    await join(h, second, await invite(h, second.email), { device: "web" });
    const make = (name: string, key: string) => second.attempt("agents.create", { name, role: "Chief of Staff", sharing: "me", idempotencyKey: key });
    const taken = await make(had[0]!.name, "second-1");
    assert.equal(taken.ok ? "" : taken.error.code, "validation.duplicate", "the first start turns this code into: that name is taken, try another one");
    assert.deepEqual(await mine(second), [], "nothing half made stays behind");
    assert.equal((await make("Pico", "second-2")).ok, true, "another name works at once");
    await h.d.hooks?.pump?.();
    assert.deepEqual((await mine(second)).map((a) => a.name), ["Pico"], "the second Aina has her own agent");
  },
);
