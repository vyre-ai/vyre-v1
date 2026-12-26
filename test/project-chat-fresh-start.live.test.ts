// A fresh start takes every chat, a project's own too. The project gets a new, empty one by itself for the people who are on it; one in the Trash gets its chat when it is brought back.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { bootHour, invite, join } from "./support/member-hour.ts";
import type { Hour, Person } from "./support/member-hour.ts";

let h: Hour;
let bea: Person, cal: Person, dan: Person;
const key = () => globalThis.crypto.randomUUID();
type Made = { projectId: string; recordId: string; channelId: string; folderId: string };
let open: Made, closed: Made, trashed: Made, archived: Made;
let taskId: string, oldTaskChat: string;
/** They were channels before: everybody could read the first and the last, the last went to the Trash. */
let twins: Made[];
let wasOpen: Made, wasShut: Made, wasOpenTrashed: Made;

function rows(sql: string, ...args: string[]): Record<string, unknown>[] {
  const db = new DatabaseSync(path.join(h.dir, "modules.db"), { readOnly: true });
  try {
    return db.prepare(sql).all(...args) as Record<string, unknown>[];
  } finally {
    db.close();
  }
}
async function until(what: string, done: () => Promise<boolean> | boolean, ms = 60_000): Promise<void> {
  const end = Date.now() + ms;
  while (!(await done())) {
    assert.ok(Date.now() < end, `never happened: ${what}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}
const channelOf = async (p: Person, m: Made): Promise<string> =>
  (await p.call("projects.get", { projectId: m.projectId })).project.channelId as string;
const mainOf = async (p: Person, channelId: string): Promise<string> =>
  (await p.call("channels.get", { channelId })).channel.mainThreadId as string;
/** The chat is there a moment before its people are let in; the row goes when everybody is in. */
const newChat = (m: Made): Promise<void> =>
  until(
    "a new chat with everybody in it",
    async () => !["", m.channelId].includes(await channelOf(bea, m)) && rows("SELECT 1 FROM projects_new_chat WHERE projectId = ?", m.projectId).length === 0,
    15_000,
  );

before(async () => {
  h = await bootHour("projrechat");
  [bea, cal, dan] = ["bea", "cal", "dan"].map((n) => h.person(n, n, `${n}@firm.test`, `${n} horse battery staple 9`)) as [Person, Person, Person];
  for (const p of [bea, cal, dan]) await join(h, p, await invite(h, p.email), { device: "web" });
  const agent = (await bea.call("agents.create", { name: "Desk", role: "Help.", sharing: "me", idempotencyKey: key() })).agent.agentId as string;
  const make = async (title: string, members: unknown[]): Promise<Made> =>
    (await bea.call("projects.create", { type: "project", title, members, idempotencyKey: key() })) as Made;
  const withCal = [{ principal: cal.personId, role: "member" }];
  open = await make("Probate launch", [...withCal, { principal: agent, role: "member" }]);
  closed = await make("Quiet matter", withCal);
  trashed = await make("Old matter", withCal);
  archived = await make("Finished matter", withCal);
  twins = [await make("Same name", withCal), await make("Same name", withCal)];
  const former = async (by: Person, name: string, visibility: string): Promise<Made> => {
    const channelId = (await by.call("channels.create", { name, visibility, memberIds: [bea.personId, cal.personId].filter((id) => id !== by.personId), idempotencyKey: key() })).channel.channelId as string;
    const made = (await by.call("projects.from_channel", { channelId, idempotencyKey: key() })) as Made;
    await until(`${name} is a project`, () => rows("SELECT 1 FROM projects_from_channel WHERE done = 1 AND channelId = ?", channelId).length === 1);
    return made;
  };
  wasOpen = await former(bea, "Town square", "public");
  wasShut = await former(bea, "Back room", "invite");
  wasOpenTrashed = await former(h.owner, "Old square", "public");
  for (const m of [wasOpen, wasOpenTrashed]) await dan.call("chat.messages.list", { threadId: await mainOf(dan, m.channelId) });
  assert.equal((await dan.attempt("channels.get", { channelId: wasShut.channelId })).ok, false);
  await bea.call("projects.archive", { projectId: archived.projectId });
  await bea.call("access.audience_set", { resource: { type: "record", id: closed.recordId }, audience: "added", idempotencyKey: key() });
  await cal.call("chat.post", { threadId: await mainOf(cal, open.channelId), body: "old words", idempotencyKey: key() });
  taskId = (await bea.call("tasks.create", { title: "Write the letter", assigned: { kind: "person", id: bea.personId }, recordId: open.recordId, idempotencyKey: key() })).task.id as string;
  oldTaskChat = (await bea.call("projects.open_task_thread", { projectId: open.projectId, taskId, idempotencyKey: key() })).threadId as string;
  await h.owner.call("records.delete", { type: "project", recordId: trashed.recordId });
  await h.owner.call("records.delete", { type: "project", recordId: wasOpenTrashed.recordId });
  await h.owner.call("backup.config_set", { target: { kind: "local", path: path.join(h.dir, "kept-backups") }, schedule: "0 3 * * *", enabled: true });
  const space = (await h.owner.call("agents.fresh_start.preview", {})).space as string;
  await h.owner.call("agents.fresh_start.run", { space, confirm: true, idempotencyKey: key() });
  await until("the fresh start is done", () => rows("SELECT 1 FROM agents_fresh_start WHERE doneAt IS NOT NULL").length === 1);
});
after(async () => {
  await h?.stop();
});

test("each project has a new, empty chat its people read and write in", async () => {
  for (const m of [open, closed]) {
    await newChat(m);
    const channelId = await channelOf(bea, m);
    assert.equal(await channelOf(cal, m), channelId);
    const thread = await mainOf(bea, channelId);
    assert.doesNotMatch(JSON.stringify(await cal.call("chat.messages.list", { threadId: thread })), /old words/);
    for (const p of [bea, cal]) await p.call("chat.post", { threadId: thread, body: `hello from ${p.label}`, idempotencyKey: key() });
    assert.match(JSON.stringify(await bea.call("chat.messages.list", { threadId: thread })), /hello from cal/);
    assert.equal((await bea.call("records.get", { type: "project", recordId: m.recordId })).record.fields.channel, channelId);
    assert.equal(rows("SELECT 1 FROM chat_channel WHERE recordId = ?", m.recordId).length, 1, "one chat, not two");
    assert.equal(rows("SELECT 1 FROM chat_thread_agent WHERE thread = ?", thread).length, 0, "the agent that was erased does not sit in it");
  }
});

test("somebody who is not on the project gets no seat in its chat, and a closed project stays closed", async () => {
  assert.equal((await dan.attempt("projects.get", { projectId: closed.projectId })).ok, false);
  for (const m of [open, closed]) {
    await newChat(m);
    const channelId = await channelOf(bea, m);
    const thread = await mainOf(bea, channelId);
    assert.equal((await dan.attempt("channels.get", { channelId })).ok, false);
    assert.equal((await dan.attempt("chat.messages.list", { threadId: thread })).ok, false);
    assert.equal((await dan.attempt("chat.post", { threadId: thread, body: "x", idempotencyKey: key() })).ok, false);
  }
});

test("a project that was an open channel has a chat everybody reads again, and one that was a closed channel has not", async () => {
  const reads = async (p: Person, m: Made): Promise<boolean> => {
    const channelId = await channelOf(bea, m);
    if (!(await p.attempt("channels.get", { channelId })).ok) return false;
    return (await p.attempt("chat.messages.list", { threadId: await mainOf(bea, channelId) })).ok;
  };
  for (const m of [wasOpen, wasShut]) await newChat(m);
  assert.deepEqual([await reads(cal, wasOpen), await reads(dan, wasOpen)], [true, true]);
  assert.deepEqual([await reads(cal, wasShut), await reads(dan, wasShut)], [true, false]);
  await h.owner.call("records.restore", { type: "project", recordId: wasOpenTrashed.recordId });
  await newChat(wasOpenTrashed);
  assert.equal(await reads(dan, wasOpenTrashed), true, "also when it lay in the Trash");
});

test("a new person on the project comes into the new chat, and leaves it with the project", async () => {
  await newChat(open);
  await bea.call("projects.members.set", { projectId: open.projectId, principal: dan.personId, role: "member", idempotencyKey: key() });
  const thread = await mainOf(dan, await channelOf(dan, open));
  await dan.call("chat.post", { threadId: thread, body: "hello from dan", idempotencyKey: key() });
  await bea.call("projects.members.remove", { projectId: open.projectId, principal: dan.personId });
  assert.equal((await dan.attempt("chat.messages.list", { threadId: thread })).ok, false);
});

test("a project brought back from the Trash gets its chat then", async () => {
  assert.equal(rows("SELECT 1 FROM chat_channel WHERE recordId = ?", trashed.recordId).length, 0, "none while it lies in the Trash");
  await h.owner.call("records.restore", { type: "project", recordId: trashed.recordId });
  await newChat(trashed);
  await cal.call("chat.post", { threadId: await mainOf(cal, await channelOf(cal, trashed)), body: "back", idempotencyKey: key() });
});

test("an archived project gets its chat too, stays archived, and is written in again once it is back", async () => {
  await newChat(archived);
  const thread = await mainOf(cal, await channelOf(cal, archived));
  const write = () => cal.attempt("chat.post", { threadId: thread, body: "hello again", idempotencyKey: key() });
  assert.equal((await write()).ok, false);
  await bea.call("projects.unarchive", { projectId: archived.projectId });
  assert.equal((await write()).ok, true);
});

test("two projects of one name each have a chat, before the fresh start and after it", async () => {
  assert.notEqual(twins[0]!.channelId, twins[1]!.channelId);
  for (const m of twins) await newChat(m);
  const [a, b] = await Promise.all(twins.map((m) => channelOf(cal, m)));
  assert.notEqual(a, b);
  for (const id of [a!, b!]) await cal.call("chat.post", { threadId: await mainOf(cal, id), body: "here", idempotencyKey: key() });
});

test("a task whose chat went can open a new one", async () => {
  await newChat(open);
  const { threadId } = await bea.call("projects.open_task_thread", { projectId: open.projectId, taskId, idempotencyKey: key() });
  assert.notEqual(threadId, oldTaskChat);
  await bea.call("chat.post", { threadId, body: "again", idempotencyKey: key() });
});
