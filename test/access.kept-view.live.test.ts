// A read view that was published once (the rows people are served) is never reused after the access changed: a person who joins later is served their own rows, a grant given later shows, and a grant taken away
// stops showing, on the very next read. Real server-role daemon, real access and Files modules: the owner, an existing member (A) and a member who joins after the view was published (B).
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { bootHour } from "./support/member-hour.ts";
import type { Hour } from "./support/member-hour.ts";
import { forPerson, keptView, seesFolder, served } from "./support/kept-view.ts";
import { shareKept } from "../modules/access/handlers/share.ts";

let h: Hour;
before(async () => {
  h = await bootHour("keptview");
});
after(async () => {
  await h?.stop();
});
const { member, folderIn, personalRoot } = keptView(() => h);

test("after a view is published, a later joiner, a later grant and a revoked grant are each served on the next read", async () => {
  const hits0 = shareKept.hits + shareKept.incremental;
  const tree = (await h.owner.call("files.tree", {})) as { roots: Array<{ key: string; folderId?: string }> };
  const root = tree.roots.find((r) => r.key === "personal" && r.folderId !== undefined)?.folderId;
  assert.ok(root, "the owner has a top folder");
  const made = (await h.owner.call("files.folder.create", {
    parentId: root,
    name: "Plans",
    idempotencyKey: "kv-folder",
  })) as {
    folder: { folderId: string };
  };
  const fid = made.folder.folderId;
  assert.ok(fid, `the folder was made: ${JSON.stringify(made).slice(0, 200)}`);
  const ref = { type: "folder", id: fid };

  const a = await member("Ana Alder", "ana");
  await h.owner.call("access.share", {
    resource: ref,
    subject: { kind: "person", id: a.personId },
    level: "view",
    idempotencyKey: "kv-share-a",
  });
  assert.equal(await seesFolder(a, fid), true, "A sees the folder shared with them (this read publishes the view)");

  // a person who joins after the view was published
  const b = await member("Ben Birch", "ben");
  assert.equal(await seesFolder(b, fid), false, "B, new, has no access yet");
  await h.owner.call("access.share", {
    resource: ref,
    subject: { kind: "person", id: b.personId },
    level: "view",
    idempotencyKey: "kv-share-b",
  });
  assert.equal(await seesFolder(b, fid), true, "B sees the folder at once after the grant");
  assert.equal(await seesFolder(a, fid), true, "A still sees it");

  // a grant taken away stops showing on the next read
  await h.owner.call("access.unshare", { resource: ref, subject: { kind: "person", id: a.personId } });
  assert.equal(await seesFolder(a, fid), false, "A lost the access and no longer sees the folder");
  assert.equal(await seesFolder(b, fid), true, "B keeps it");

  // a member who leaves the Space no longer sees it either
  await h.owner.call("access.unshare", { resource: ref, subject: { kind: "person", id: b.personId } });
  assert.equal(await seesFolder(b, fid), false, "B lost it too");
  assert.ok(
    shareKept.hits + shareKept.incremental > hits0,
    "the published view was reused during the run (the shortcut is the path under test)",
  );
});

test("after a view is published, a person added to a group sees what the group was given on the next read, and loses it when removed", async () => {
  const tree = (await h.owner.call("files.tree", {})) as { roots: Array<{ key: string; folderId?: string }> };
  const root = tree.roots.find((r) => r.key === "personal" && r.folderId !== undefined)?.folderId;
  const made = (await h.owner.call("files.folder.create", {
    parentId: root,
    name: "Team plans",
    idempotencyKey: "kv-folder-2",
  })) as {
    folder: { folderId: string };
  };
  const fid = made.folder.folderId;
  const ref = { type: "folder", id: fid };
  const c = await member("Cy Cedar", "cy");
  const group = (await h.owner.call("access.groups.create", { name: "Planners", idempotencyKey: "kv-group" })) as {
    group: { id: string };
  };
  const gid = group.group.id;
  await h.owner.call("access.share", {
    resource: ref,
    subject: { kind: "group", id: gid },
    level: "view",
    idempotencyKey: "kv-share-group",
  });
  assert.equal(await seesFolder(c, fid), false, "C is not in the group: this read publishes the view");
  await h.owner.call("access.groups.add_member", { groupId: gid, member: { kind: "person", id: c.personId } });
  assert.equal(await seesFolder(c, fid), true, "C joins the group and sees the folder on the next read");
  await h.owner.call("access.groups.remove_member", { groupId: gid, member: { kind: "person", id: c.personId } });
  assert.equal(await seesFolder(c, fid), false, "C leaves the group and no longer sees it");
});

test("after a view is published, a grant given to a role shows to its members on the next read and goes when the grant is removed", async () => {
  const tree = (await h.owner.call("files.tree", {})) as { roots: Array<{ key: string; folderId?: string }> };
  const root = tree.roots.find((r) => r.key === "personal" && r.folderId !== undefined)?.folderId;
  const made = (await h.owner.call("files.folder.create", {
    parentId: root,
    name: "Everyone plans",
    idempotencyKey: "kv-folder-3",
  })) as {
    folder: { folderId: string };
  };
  const fid = made.folder.folderId;
  const ref = { type: "folder", id: fid };
  const d = await member("Di Dale", "di");
  const roles = (await h.owner.call("access.roles.list")).roles as Array<{ id: string; name: string }>;
  const memberRole = roles.find((r) => r.name === "Member")!;
  assert.equal(await seesFolder(d, fid), false, "D has no access yet: this read publishes the view");
  await h.owner.call("access.share", {
    resource: ref,
    subject: { kind: "role", id: memberRole.id },
    level: "view",
    idempotencyKey: "kv-share-role",
  });
  assert.equal(await seesFolder(d, fid), true, "D holds the role and sees the folder on the next read");
  await h.owner.call("access.unshare", { resource: ref, subject: { kind: "role", id: memberRole.id } });
  assert.equal(await seesFolder(d, fid), false, "the role's grant is gone and so is the folder");
});

// Which path serves the next read: a change to resources or to one grant is taken in place (changedRoots, the incremental path); a change to principals, roles, role assignments, groups, policies or a label changes restOf/the
// resources and the rows are built again (the designed answer), so those tests assert the right answer whichever of the two served it and name the path in the message. Time is the one change that writes nothing to the
// log: shareOf drops a kept view when ctx.now() reaches its `until` (the earliest expiry of a grant it holds), which the expiry test exercises.
// ---- the changes a change counter could miss: each test publishes a view with a read, changes the access, and reads again at once ----

test("a label raised after a view was published takes the folder away from a member whose clearance does not reach it, at once", async () => {
  const fid = await folderIn(await personalRoot(), "Labelled", "kv-folder-label");
  const ref = { type: "folder", id: fid };
  const e = await member("Eli Elm", "eli");
  await h.owner.call("access.share", {
    resource: ref,
    subject: forPerson(e),
    level: "view",
    idempotencyKey: "kv-share-label",
  });
  assert.equal(await seesFolder(e, fid), true, "E sees the folder: this read publishes the view");
  await h.owner.call("access.labels.set", { resource: ref, label: "restricted" });
  const r = await served(() => seesFolder(e, fid));
  assert.equal(
    r.out,
    false,
    `the folder is restricted and E's clearance does not reach it (kept ${r.kept}, rebuilt ${r.built})`,
  );
  await h.owner.call("access.labels.set", { resource: ref, label: "internal" });
  assert.equal(await seesFolder(e, fid), true, "the label is lowered and E sees it again");
});

test("a suspended person is no longer served", async () => {
  const fid = await folderIn(await personalRoot(), "Suspend", "kv-folder-suspend");
  const ref = { type: "folder", id: fid };
  const f = await member("Fay Fir", "fay");
  await h.owner.call("access.share", {
    resource: ref,
    subject: forPerson(f),
    level: "view",
    idempotencyKey: "kv-share-suspend",
  });
  assert.equal(await seesFolder(f, fid), true, "F sees the folder: this read publishes the view");
  await h.owner.call("members.suspend", { personId: f.personId });
  const gone = await f.attempt("access.lists", { type: "folder", section: "shared" });
  assert.equal(gone.ok, false, "a suspended person is refused");
});

test("a role given to a person after a view was published shows what the role holds on the next read, and a role taken away takes it", async () => {
  const fid = await folderIn(await personalRoot(), "Role only", "kv-folder-role");
  const ref = { type: "folder", id: fid };
  const g = await member("Gus Gray", "gus");
  const roles = (await h.owner.call("access.roles.list")).roles as Array<{ id: string; name: string }>;
  const base = roles.find((r) => r.name === "Member")!;
  const role = (await h.owner.call("access.roles.create", { name: "Plan readers", cloneFrom: base.id })).role as {
    id: string;
  };
  await h.owner.call("access.share", {
    resource: ref,
    subject: { kind: "role", id: role.id },
    level: "view",
    idempotencyKey: "kv-share-plan-role",
  });
  assert.equal(await seesFolder(g, fid), false, "G does not hold the role: this read publishes the view");
  await h.owner.call("access.roles.assign", { subject: forPerson(g), roleId: role.id });
  assert.equal(await seesFolder(g, fid), true, "G is given the role and sees the folder on the next read");
  await h.owner.call("access.roles.unassign", { subject: forPerson(g), roleId: role.id });
  assert.equal(await seesFolder(g, fid), false, "the role is taken away and so is the folder");
});
