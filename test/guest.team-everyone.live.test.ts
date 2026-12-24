// "Everyone" is the team. A guest (a client, somebody from outside) is in that group in Spaces where they were invited with the Guest role, and still opens only what a person shared with them by name.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { api } from "./member-key-kit.ts";
import { joinGuest, world } from "./guest-channel-kit.ts";

type Ref = { type: string; id: string };
let w: Awaited<ReturnType<typeof world>>;
let nora: { personId: string; token: string };
let n = 0;
const EVERYONE = { kind: "group", id: "grp_everyone" };

before(async () => {
  w = await world();
  const roles = (await w.o("access.roles.list")).roles as Array<{ id: string; name: string }>;
  const guest = roles.find((r) => r.name === "Guest")!.id;
  const inv = await w.o("members.invites.create", { role: guest, email: "nora@example.com", idempotencyKey: "ge-inv" });
  nora = await joinGuest(w.d, inv.link as string, "nora");
  // a guest who joined before new guests were kept out of the group: they are in it, and that must open nothing
  await api(w.d, w.d.token, "access.groups.add_member", {
    groupId: EVERYONE.id,
    member: { kind: "person", id: nora.personId },
    idempotencyKey: "ge-group",
  });
  const { groups } = await w.o("access.groups.list");
  assert.ok(JSON.stringify(groups).includes(EVERYONE.id));
});
after(async () => {
  await w?.stop();
});

const as = (token: string, cap: string, input: Record<string, unknown>) =>
  api(w.d, token, cap, { idempotencyKey: `ge-${++n}`, ...input });
const share = (resource: Ref, subject: { kind: string; id: string }) =>
  w.o("access.share", { resource, subject, level: "use", idempotencyKey: `ge-share-${++n}` });

/** Shared with the team: a member opens it, the guest does not. Then given to the guest by name: they do. */
async function onlyByName(ref: Ref, reads: Array<[cap: string, input: Record<string, unknown>]>): Promise<void> {
  const open = async (token: string) => {
    const out: string[] = [];
    for (const [cap, input] of reads) out.push(`${cap} ${(await as(token, cap, input)).status === 200 ? "open" : "shut"}`);
    return out;
  };
  const all = (word: string) => reads.map(([cap]) => `${cap} ${word}`);
  assert.deepEqual(await open(nora.token), all("shut"), "before anything is shared");
  await share(ref, EVERYONE);
  assert.deepEqual(await open(w.maya.token), all("open"), "Maya is on the team");
  assert.deepEqual(await open(nora.token), all("shut"), "Nora is a guest, and nobody named her");
  await share(ref, { kind: "person", id: nora.personId });
  assert.deepEqual(await open(nora.token), all("open"), "somebody named her");
}

test("a project shared with Everyone, and the chats in it, stay shut to a guest until somebody names them", async () => {
  const p = await w.o("projects.create", { type: "project", title: "Plan", idempotencyKey: "ge-project" });
  const projectId = (p.project?.projectId ?? p.project?.id ?? p.projectId) as string;
  const { thread } = await w.o("threads.start", {
    kind: "chat",
    agentIds: [w.agent],
    title: "In project",
    projectId,
    idempotencyKey: "ge-chat",
  });
  await onlyByName({ type: "project", id: projectId }, [
    ["projects.get", { projectId }],
    ["threads.get", { threadId: thread.threadId }],
    ["chat.messages.list", { threadId: thread.threadId }],
    ["chat.post", { threadId: thread.threadId, body: "hi" }],
  ]);
});

const folder = async (name: string): Promise<string> => {
  const { roots } = await w.o("files.tree", {});
  const root = (roots as Array<{ key: string; folderId?: string }>).find((r) => r.key === "personal" && r.folderId)!;
  return (await w.o("files.folder.create", { parentId: root.folderId, name, idempotencyKey: `ge-${name}` })).folder.folderId;
};
const file = async (folderId: string, name: string): Promise<string> =>
  (await w.o("files.create", { folderId, name, content: { text: "Numbers" }, idempotencyKey: `ge-${name}` })).file.fileId;

test("a file shared with Everyone stays shut to a guest until somebody names them", async () => {
  const fileId = await file(await folder("One"), "one.md");
  await onlyByName({ type: "file", id: fileId }, [["files.get", { fileId }]]);
});

test("a folder shared with Everyone, and what is in it, stays shut to a guest until somebody names them", async () => {
  const folderId = await folder("Many");
  const fileId = await file(folderId, "many.md");
  await onlyByName({ type: "folder", id: folderId }, [
    ["files.get", { fileId }],
    ["files.list", { folder: folderId }],
  ]);
});

test("a record shared with Everyone stays shut to a guest until somebody names them", async () => {
  const { record } = await w.o("records.create", { type: "contact", fields: { name: "Hana" }, idempotencyKey: "ge-record" });
  await w.o("access.audience_set", { resource: { type: "record", id: record.id }, audience: "added", idempotencyKey: "ge-aud" });
  await onlyByName({ type: "record", id: record.id }, [["records.get", { type: "contact", recordId: record.id }]]);
});

test("a guest who came by the join link, a small group a guest is put in, and the company under its second name", async () => {
  await w.o("members.join_link.create", {});
  // this Space has no address of its own to put in a link, so the code comes from where it is kept
  const [{ code }] = w.d.db.all("SELECT code FROM members_join_link") as [{ code: string }];
  const asked = await as("", "members.join_link.request", { code, name: "Ivo", email: "ivo@example.com" });
  assert.equal(asked.status, 200, JSON.stringify(asked));
  const { requests } = await w.o("members.join_requests.list", {});
  const made = await w.o("members.join_requests.approve", { requestId: requests[0].id ?? requests[0].requestId });
  const ivo = await joinGuest(w.d, made.link as string, "ivo");
  await w.o("access.groups.add_member", { groupId: EVERYONE.id, member: { kind: "person", id: ivo.personId }, idempotencyKey: "ge-ivo" });

  const fileId = await file(await folder("Three"), "three.md");
  const ref = { type: "file", id: fileId };
  const status = async (token: string) => (await as(token, "files.get", { fileId })).status === 200;
  await share(ref, EVERYONE);
  await as(w.d.token, "access.share", { resource: ref, subject: { kind: "group", id: "space" }, level: "use" });
  assert.deepEqual([await status(w.maya.token), await status(nora.token), await status(ivo.token)], [true, false, false]);

  const g = await w.o("access.groups.create", { name: "Clients", idempotencyKey: "ge-clients" });
  const groupId = (g.group?.id ?? g.groupId ?? g.id) as string;
  await w.o("access.groups.add_member", { groupId, member: { kind: "person", id: ivo.personId }, idempotencyKey: "ge-ivo2" });
  await share(ref, { kind: "group", id: groupId });
  assert.deepEqual([await status(nora.token), await status(ivo.token)], [false, true], "only Ivo is in the group");
});
