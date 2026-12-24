// A project that goes to the Trash takes its own folder with it, and nobody is asked a second time: the person who deleted the project said yes to that. An agent did not, so then
// the folder stays until a person deletes it. It is only ever the project's own folder: the record's
// `folder` field can be changed by anyone who may edit the record, so it is never what decides which folder goes.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { bootReach, type Reach } from "./support/reach-kit.ts";

interface Made {
  recordId: string;
  folderId: string;
}
let r: Reach;
before(async () => {
  r = await bootReach();
});
after(async () => {
  await r?.stop();
});

/** Everything that waits for the server's own follow-up work has run, several times over, so a question asked on a retry would be here too. */
const settle = async (): Promise<void> => {
  for (let i = 0; i < 6; i++) await r.d.hooks?.pump?.();
};
const questions = async (): Promise<string[]> =>
  ((await r.must("owner", "tasks.list", { scope: "all", limit: 500 })).tasks as Array<{ kind: string; state: string; title: string }>)
    .filter((t) => t.kind === "approve" && t.state === "awaiting_approval")
    .map((t) => t.title);
const inTrash = async (folderId: string): Promise<boolean> =>
  typeof (await r.must("owner", "files.folder.get", { folderId })).folder.deletedAt === "number";
const project = async (title: string): Promise<Made> => {
  const made = await r.must("owner", "projects.create", { type: "project", title });
  await r.must("owner", "files.create", { folderId: made.folderId, name: "plan.md", content: { text: "the plan" } });
  await settle();
  return made;
};
const remove = (p: Made): Promise<unknown> => r.must("owner", "records.delete", { type: "project", recordId: p.recordId });

test("a person deletes a project: its folder is in the Trash, no question is asked, and restoring brings the folder back", async () => {
  const p = await project("House");
  const before = await questions();
  await remove(p);
  await settle();
  assert.deepEqual(await questions(), before, "nobody is asked about the folder");
  assert.equal(await inTrash(p.folderId), true);
  await r.must("owner", "records.restore", { type: "project", recordId: p.recordId });
  await settle();
  assert.equal(await inTrash(p.folderId), false);
  assert.equal((await r.must("owner", "files.list", { folder: p.folderId })).files.length, 1, "with its file");
  assert.deepEqual(await questions(), before);
});

test("a project whose folder field points at another project's folder takes its own folder, never the other one", async () => {
  const [mine, other] = [await project("Mine"), await project("Other")];
  await r.must("owner", "records.update", { type: "project", recordId: mine.recordId, patch: { folder: other.folderId } });
  await settle();
  await remove(mine);
  await settle();
  assert.equal(await inTrash(other.folderId), false, "the other project keeps its folder");
  assert.equal(await inTrash(mine.folderId), true);
});

test("a project record made around a folder that lies elsewhere in Files leaves that folder where it is", async () => {
  const about = await r.must("owner", "projects.create", { type: "project", title: "Shelf" });
  const far = (await r.must("owner", "files.folder.create", { parentId: about.folderId, name: "Contracts" })).folder;
  const made = await r.must("owner", "records.create", { type: "project", fields: { title: "Around", folder: far.folderId } });
  await settle();
  const before = await questions();
  await r.must("owner", "records.delete", { type: "project", recordId: made.record.id });
  await settle();
  assert.equal(await inTrash(far.folderId), false);
  assert.deepEqual(await questions(), before, "and nobody is asked about it");
});

test("an agent that deletes a project does not get the folder with it: the folder stays, nobody is asked, and a person can delete it", async () => {
  const p = await project("Asked");
  for (const [type, id] of [
    ["record", p.recordId],
    ["folder", p.folderId],
  ])
    await r.must("owner", "access.share", {
      resource: { type, id },
      subject: { kind: "agent", id: r.assistant("owner") },
      level: "manage",
    });
  // an Assistant deletes no records of its own accord: an admin gives it a role that may
  const member = ((await r.must("owner", "access.roles.list", {})).roles as Array<{ id: string; name: string; builtIn?: boolean }>).find((x) => x.builtIn && /member/i.test(x.name));
  const { role } = await r.must("owner", "access.roles.create", { name: "Clears up", cloneFrom: member?.id, assignableToAgents: true });
  const permissions = [...new Set([...role.permissions, "records.edit", "records.delete"])];
  const { previewHash } = await r.must("owner", "access.roles.preview", { roleId: role.id, permissions });
  await r.must("owner", "access.roles.apply", { roleId: role.id, permissions, previewHash });
  await r.must("owner", "access.roles.assign", { subject: { kind: "agent", id: r.assistant("owner") }, roleId: role.id });
  const before = (await questions()).length;
  const other = await project("Alone");
  await r.must("owner", "access.share", {
    resource: { type: "folder", id: other.folderId },
    subject: { kind: "agent", id: r.assistant("owner") },
    level: "manage",
  });
  const alone = await r.act("owner", "files_folder_delete", { folderId: other.folderId });
  await settle();
  assert.equal((await questions()).length, before + 1, `its own delete of a folder is asked: ${alone.text.slice(0, 300)}`);
  const whole = await r.act("owner", "records_delete", { type: "project", recordId: p.recordId });
  await settle();
  assert.equal(whole.ok, true, `the project itself goes without a question: ${whole.text.slice(0, 300)}`);
  assert.equal(await inTrash(p.folderId), false, "its folder stays, with its files");
  assert.equal((await questions()).length, before + 1, "and nobody is asked about it");
  await r.must("owner", "files.folder.delete", { folderId: p.folderId });
  assert.equal(await inTrash(p.folderId), true, "a person can still delete it");
});
