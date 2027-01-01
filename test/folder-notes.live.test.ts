// A person who may open a folder but not the one above it follows that folder\x27s notes only: the screen\x27s own walk, asked as that person.
// Real server, two real people.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { folderNotesMap } from "../ui/src/v2/room/folder-notes.ts";
import type { FollowedFile } from "../ui/src/v2/room/folder-notes.ts";
import { bootHour, join } from "./support/member-hour.ts";
import type { Hour, Person } from "./support/member-hour.ts";

let h: Hour;
before(async () => {
  h = await bootHour("foldernotes");
});
after(async () => {
  await h?.stop();
});

const shownTo = async (p: Person, folderId: string): Promise<string[]> => {
  const call = (cap: string, input: unknown): Promise<unknown> => p.call(cap, input as Record<string, unknown>);
  const files = (await folderNotesMap.out!({ thread: { folderId } }, {}, undefined, call)) as { files: FollowedFile[] };
  return files.files.map((f) => `${f.name} in ${f.folderName}`);
};

test("the folder above, which was not shared, gives nothing to the second person", async () => {
  const tree = (await h.owner.call("files.tree", {})) as { roots: Array<{ key: string; folderId?: string }> };
  const root = tree.roots.find((r) => r.key === "personal" && r.folderId !== undefined)!.folderId!;
  const folder = async (parentId: string, name: string): Promise<string> =>
    ((await h.owner.call("files.folder.create", { parentId, name, idempotencyKey: `fn-${name}` })) as { folder: { folderId: string } }).folder.folderId;
  const outer = await folder(root, "Clients");
  const inner = await folder(outer, "Harbor work");
  await h.owner.call("files.create", { folderId: outer, name: "CLAUDE.md", content: { text: "Be brief." }, idempotencyKey: "fn-a" });
  await h.owner.call("files.create", { folderId: inner, name: "AGENTS.md", content: { text: "Quote in dollars." }, idempotencyKey: "fn-b" });

  const roles = (await h.owner.call("access.roles.list")).roles as Array<{ id: string; name: string }>;
  const inv = await h.owner.call("members.invites.create", { role: roles.find((r) => r.name === "Member")!.id, email: "ana@firm.test" });
  const ana = h.person("Ana Alder", "ana", "ana@firm.test", "ana horse battery staple 9");
  await join(h, ana, decodeURIComponent(new URL(String(inv.link)).pathname.split("/").pop()!), { device: "web" });
  await h.owner.call("access.share", { resource: { type: "folder", id: inner }, subject: { kind: "person", id: ana.personId }, level: "view", idempotencyKey: "fn-share" });

  assert.deepEqual(await shownTo(h.owner, inner), ["CLAUDE.md in Clients", "AGENTS.md in Harbor work"]);
  assert.deepEqual(await shownTo(ana, inner), ["AGENTS.md in Harbor work"]);
});
