// The move of the old channels when a server starts: each one is the main chat of a project of its own, with the same people and nobody else, its messages where they were. A second start changes nothing.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { boot, hostLog, seededDir, waitFor } from "./memory-live-kit.ts";
import { standIn } from "./member-key-kit.ts";
import { joinGuest } from "./guest-channel-kit.ts";
import { as, join } from "./support/people.ts";
import type { Out } from "./support/people.ts";

const got = async (r: Promise<Out>, what: string) => {
  const out = await r;
  assert.equal(out.status, 200, `${what}: ${JSON.stringify(out.data)}`);
  return out.data;
};
type Row = Record<string, string>;
const rows = (dir: string, sql: string): Row[] => {
  const db = new DatabaseSync(path.join(dir, "modules.db"), { readOnly: true });
  db.exec("PRAGMA busy_timeout = 5000");
  try {
    return db.prepare(sql).all() as Row[];
  } finally {
    db.close();
  }
};

test("the old channels become projects at the next start, with the same people", { timeout: 600_000 }, async () => {
  const dir = seededDir();
  let d = await boot(dir, standIn);
  try {
    const owner = as(d, d.token);
    const maya = await join(d, owner, "Member", "maya", "maya");
    const noah = await join(d, owner, "Member", "noah", "noah");
    const make = async (by: typeof owner, name: string, visibility: string, memberIds: string[] = []) => {
      const { channel } = await got(by("channels.create", { name, visibility, memberIds }), name);
      const sent = await got(by("chat.post", { threadId: channel.mainThreadId, body: `first words in ${name}` }), "a message");
      return { id: channel.channelId as string, thread: channel.mainThreadId as string, sent };
    };
    const hers = await make(as(d, maya.token), "margins", "invite");
    const both = await make(owner, "payroll", "invite", [maya.id]);
    const open = await make(owner, "lunch", "public");
    const asleep = await make(owner, "summer", "invite");
    await got(owner("channels.archive", { channelId: asleep.id }), "put away");
    const partners = await make(as(d, maya.token), "partners", "invite", [noah.id]);
    const invite = await got(as(d, maya.token)("threads.invite_guest", { threadId: partners.thread, email: "gwen@example.com", level: "reply" }), "a guest");
    const gwen = await joinGuest(d, invite.link, "gwen", "Gwen");
    // the key the server moves a channel with can be worked out from the channel's id: Noah spends Maya's on a channel of his own
    const his = await make(as(d, noah.token), "notes", "invite");
    await got(as(d, noah.token)("projects.from_channel", { channelId: his.id, idempotencyKey: `move:${hers.id}` }), "his own");
    const inside = await got(owner("projects.create", { type: "project", title: "Harbour" }), "a project with a chat of its own");
    await d.stop();

    d = await boot(dir, standIn);
    const doneOf = () => rows(dir, "SELECT channelId, projectId, recordId, folderId FROM projects_project");
    const ids = [hers.id, both.id, open.id, asleep.id, partners.id];
    await waitFor(
      async () => (rows(dir, "SELECT channelId FROM projects_from_channel WHERE done = 1").filter((r) => ids.includes(r.channelId)).length === ids.length ? true : null),
      60_000,
      () => {
        const m = rows(dir, "SELECT channelId, title, done, folderId IS NOT NULL AS f, recordId IS NOT NULL AS r FROM projects_from_channel");
        return `not all of them are moved: ${JSON.stringify(m.map((x) => [x.title, x.done, x.f, x.r]))} ${hostLog(d)}`;
      },
    );
    const of = (id: string) => doneOf().filter((p) => p.channelId === id);
    for (const id of ids) assert.equal(of(id).length, 1, "one project each");
    const reads = async (token: string, c: { id: string; thread: string }): Promise<string> => {
      const call = as(d, token);
      const p = of(c.id)[0];
      const all = [
        await call("projects.get", { projectId: p.projectId }),
        await call("records.get", { type: "project", recordId: p.recordId }),
        await call("files.folder.get", { folderId: p.folderId }),
        await call("threads.get", { threadId: c.thread }),
      ];
      return all.map((r) => (r.status === 200 ? "y" : "n")).join("");
    };
    assert.equal(await reads(maya.token, hers), "yyyy", "hers is still hers");
    assert.equal(await reads(d.token, hers), "nnnn", "and not the owner's, who was not in it");
    assert.equal(await reads(noah.token, hers), "nnnn");
    assert.equal(await reads(maya.token, both), "yyyy");
    assert.equal(await reads(noah.token, both), "nnnn");
    assert.equal(await reads(noah.token, open), "yyyy", "an open one stays readable for everybody");
    assert.equal(await reads(noah.token, partners), "yyyy");
    assert.equal(await reads(gwen.token, partners), "nnny", "a guest of the chat stays in the chat, and the project is not theirs");
    const file = await got(as(d, maya.token)("files.create", { name: "wages.md", folderId: of(partners.id)[0].folderId, content: { text: "later" } }), "a file");
    assert.notEqual((await as(d, gwen.token)("files.read", { fileId: file.file.fileId })).status, 200, "nor a file put there later");
    await got(as(d, gwen.token)("chat.post", { threadId: partners.thread, body: "still here" }), "the guest still writes in the chat");
    const said = await got(as(d, maya.token)("chat.messages.list", { threadId: both.thread }), "what was written");
    assert.match(JSON.stringify(said), /first words in payroll/);
    const away = rows(dir, "SELECT projectId FROM projects_archived").map((r) => r.projectId);
    assert.deepEqual(away, [of(asleep.id)[0].projectId], "the channel that was put away is a project that is put away");
    assert.equal(doneOf().filter((p) => p.projectId === inside.projectId).length, 1);
    assert.equal(rows(dir, `SELECT 1 FROM projects_from_channel WHERE channelId = '${inside.channelId}'`).length, 0, "a project's own chat is left alone");

    const before = doneOf();
    await d.stop();
    d = await boot(dir, standIn);
    await got(as(d, d.token)("projects.list", {}), "it is up");
    await d.hooks?.pump?.();
    assert.deepEqual(doneOf(), before, "a second start makes nothing new");
  } finally {
    await d.stop();
  }
});
