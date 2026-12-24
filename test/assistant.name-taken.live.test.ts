// A new member's Assistant is made when a removed member's folder of the same name is still there (#936, Larkin 30 Nov 2026: the folder's delete waited for an approval, the new member's Assistant failed five
// times and the event was skipped for good). A real server-role daemon: Aina joins and has her Assistant, she is removed (her Assistant folder goes to the trash) and the owner takes the folder back, a second Aina joins and still gets one, and
// the app's own call for "my agents" never has to ask for an agent that is not there.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { bootHour, invite, join } from "./support/member-hour.ts";
import type { Hour, Person } from "./support/member-hour.ts";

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
  ).agents.filter((a) => a.ownerId === p.personId && a.role === "assistant");

test(
  "a second member with the same first name gets an Assistant although the removed one's folder is there again",
  { timeout: 240_000 },
  async () => {
    const first = h.person("Aina", "aina1", "aina1@firm.test", "aina horse battery staple 9");
    await join(h, first, await invite(h, first.email), { device: "web" });
    await h.d.hooks?.pump?.();
    const had = await mine(first);
    assert.equal(had.length, 1, "the first Aina has her Assistant");
    const named = async (): Promise<Array<{ id: string; name: string }>> =>
      ((await h.owner.call("files.folder.search", { q: "Assistant", scope: "folders", limit: 50 })) as { folders: Array<{ id: string; name: string }> })
        .folders.filter((f) => f.name === had[0]!.name);
    const folder = h.d.db!.all("SELECT id FROM files_folder WHERE name = ?", had[0]!.name) as Array<{ id: string }>;
    assert.equal(folder.length, 1, "her Assistant has its folder");
    await h.owner.call("members.remove", { personId: first.personId, plan: [], reason: "left the firm" });
    await h.d.hooks?.pump?.();
    assert.deepEqual(await named(), [], "her Assistant's folder went with her, without a second question");
    // it stays private: nobody else brings it back from the Trash
    await assert.rejects(h.owner.call("files.folder.restore", { folderId: folder[0]!.id }), /no folder by that name/);
    // the owner makes a folder of that name where it was: the name is taken in Files again
    const was = h.d.db!.all("SELECT parent_id FROM files_folder WHERE id = ?", folder[0]!.id)[0] as { parent_id: string };
    await h.owner.call("files.folder.create", { parentId: was.parent_id, name: had[0]!.name, idempotencyKey: "taken-1" });
    assert.equal((await named()).length, 1, "the name is taken");
    const second = h.person("Aina", "aina2", "aina2@firm.test", "aina horse battery staple 8");
    await join(h, second, await invite(h, second.email), { device: "web" });
    let got: Array<{ name: string }> = [];
    for (let i = 0; i < 60 && got.length === 0; i++) {
      await h.d.hooks?.pump?.();
      got = await mine(second);
      if (got.length === 0) await new Promise((r) => setTimeout(r, 500));
    }
    assert.equal(got.length, 1, "the second Aina has an Assistant");
    assert.notEqual(got[0]!.name, had[0]!.name, "the second Aina's Assistant took the next free name");
  },
);
