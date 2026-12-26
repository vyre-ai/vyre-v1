// A project page made on its own (not with New project) becomes a real project by itself, also when it already has people: the lead a person named leads it, and who the page was shared with is on it.
// A lead that an agent wrote lets nobody in.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { bootReach, PEOPLE, type Reach } from "./support/reach-kit.ts";

type Member = { principal: string; role: string };
type Row = { projectId: string; recordId: string; channelId?: string; folderId?: string };
const type = "project";
let r: Reach;
before(async () => {
  r = await bootReach();
});
after(async () => {
  await r?.stop();
});

const pump = async (): Promise<void> => {
  for (let i = 0; i < 8; i++) await r.d.hooks?.pump?.();
};
const page = async (title: string): Promise<string> => {
  const { record } = await r.must("owner", "records.create", { type, fields: { title } });
  await pump();
  return record.id as string;
};
/** The project the server's own clean-up made of the page, and its people. */
const adopted = async (recordId: string): Promise<{ project: Row; roles: Map<string, string> }> => {
  await pump();
  await r.d.hooks?.runPeriodic?.("projects.folder_backfill");
  await pump();
  const { projects } = (await r.must("owner", "projects.list", {})) as { projects: Row[] };
  const project = projects.find((p) => p.recordId === recordId);
  assert.ok(project, "the page is a project now");
  const { members } = (await r.must("owner", "projects.members.list", { projectId: project.projectId })) as { members: Member[] };
  return { project, roles: new Map(members.map((m) => [m.principal, m.role])) };
};
const inChat = async (p: Row): Promise<boolean> =>
  JSON.stringify(await r.must("owner", "channels.get", { channelId: p.channelId })).includes(PEOPLE.member);

test("a page whose lead a person named becomes a project that lead leads, with its folder and its chat", async () => {
  const recordId = await page("Named lead");
  await r.must("owner", "records.update", { type, recordId, patch: { lead: PEOPLE.member } });
  const { project, roles } = await adopted(recordId);
  assert.equal(roles.get(PEOPLE.member), "lead");
  const { record } = await r.must("owner", "records.get", { type, recordId });
  assert.equal(record.fields.lead, PEOPLE.member);
  assert.equal(record.fields.folder, project.folderId, "it keeps the folder it had");
  assert.equal(await inChat(project), true, "the lead is in the project's chat");
  const chat = await r.as("member", "channels.get", { channelId: project.channelId });
  assert.equal(chat.status, 200, JSON.stringify(chat.data).slice(0, 300));
  const rename = await r.as("member", "files.folder.create", { parentId: project.folderId, name: "By the lead" });
  assert.equal(rename.status, 200, JSON.stringify(rename.data).slice(0, 300));
});

test("a page that was shared with somebody becomes a project they are on", async () => {
  const recordId = await page("Shared page");
  await r.must("owner", "access.share", {
    resource: { type: "record", id: recordId },
    subject: { kind: "person", id: PEOPLE.member },
    level: "edit",
  });
  await r.must("owner", "access.share", {
    resource: { type: "record", id: recordId },
    subject: { kind: "person", id: PEOPLE.guest },
    level: "view",
    conditions: { expiresAt: Date.now() + 3_600_000 },
  });
  const { project, roles } = await adopted(recordId);
  assert.equal(roles.get(PEOPLE.owner), "member", "who made the page is on the project");
  assert.equal(roles.get(PEOPLE.member), "member");
  assert.equal(roles.has(PEOPLE.guest), false, "a share that ends does not become a lasting role");
  assert.equal(await inChat(project), true);
});

test("a lead that an agent wrote lets nobody in", async () => {
  const recordId = await page("Written by an agent");
  const wrote = await r.act("owner", "records_update", { type, recordId, patch: { lead: PEOPLE.member } });
  assert.equal(wrote.ok, true, wrote.text.slice(0, 300));
  const { project, roles } = await adopted(recordId);
  assert.equal(roles.has(PEOPLE.member), false);
  assert.equal(await inChat(project), false);
});

test("a folder that was closed by hand stays closed when its page becomes a project", async () => {
  const recordId = await page("Closed folder");
  const person = { kind: "person", id: PEOPLE.member };
  await r.must("owner", "access.share", { resource: { type: "record", id: recordId }, subject: person, level: "edit" });
  await pump();
  const { record } = await r.must("owner", "records.get", { type, recordId });
  const folder = { type: "folder", id: record.fields.folder as string };
  await r.must("owner", "access.audience_set", { resource: folder, audience: "added" });
  await r.must("owner", "access.unshare", { resource: folder, subject: person });
  const add = async (who: "owner" | "member", name: string): Promise<number> =>
    (await r.as(who, "files.folder.create", { parentId: folder.id, name })).status;
  assert.notEqual(await add("member", "Before"), 200, "the folder is closed to them");
  const { project, roles } = await adopted(recordId);
  assert.equal(project.folderId, folder.id);
  assert.equal(roles.get(PEOPLE.member), "member", "they are on the project");
  assert.equal(await inChat(project), true, "and in its chat");
  assert.notEqual(await add("member", "After"), 200, "the folder is still closed to them");
  assert.equal(await add("owner", "Mine"), 200, "who closed it still has it");
  // it stays so after the next clean-up too, and opens when somebody opens it
  await r.d.hooks?.runPeriodic?.("projects.folder_backfill");
  await pump();
  assert.notEqual(await add("member", "Later"), 200);
  await r.must("owner", "access.audience_set", { resource: folder, audience: "space" });
  assert.equal(await add("member", "Opened"), 200);
});
