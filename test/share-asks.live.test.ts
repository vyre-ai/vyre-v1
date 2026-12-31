// When an agent gives somebody access they did not have, its person is asked first, whatever the thing is and whoever gets it. What gives nobody anything new asks nothing.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { bootReach, type Reach, type ToolOut, type Who } from "./support/reach-kit.ts";

let r: Reach;
let things: Record<string, string>;
let folder: { type: string; id: string };
before(async () => {
  r = await bootReach();
  const p = await r.must("member", "projects.create", { type: "project", title: "Clinic move" });
  const chat = await r.must("member", "chat.start", { kind: "chat", agentIds: [r.assistant("member")], title: "Lunch plan" });
  things = { project: p.projectId, folder: p.folderId, channel: p.channelId, record: p.recordId, thread: chat.thread.threadId };
  folder = { type: "folder", id: p.folderId };
  for (let i = 0; i < 3; i++) await r.d.hooks?.pump?.();
});
after(async () => { await r?.stop(); });

const TESS = { kind: "person", id: "usr_tess" };
const SANA = { kind: "person", id: "usr_sana" };
type Thing = { type: string; id: string };
const grantsOf = async (resource: Thing, who: Who = "member"): Promise<string> => JSON.stringify(await r.must(who, "access.shares_of", { resource }));
const share = (input: Record<string, unknown>): Promise<ToolOut> => r.act("member", "access_share", input);
type Card = { id: string; title?: string };
const cards = async (who: Who): Promise<Card[]> => (await r.must(who, "tasks.list", { scope: "all", limit: 100 })).tasks as Card[];
/** the cards a call made */
const asked = async (call: () => Promise<ToolOut>, who: Who = "member"): Promise<{ out: ToolOut; made: Card[] }> => {
  const had = new Set((await cards(who)).map((c) => c.id));
  const out = await call();
  return { out, made: (await cards(who)).filter((c) => !had.has(c.id)) };
};

test("sharing any kind of thing with a guest asks first, and the card says who gets what", async (t) => {
  for (const type of ["project", "folder", "channel", "record", "thread"])
    await t.test(type, async () => {
      const resource = { type, id: things[type]! };
      const { out, made } = await asked(() => share({ resource, subject: TESS, level: "view" }));
      assert.equal(made.length, 1, `one card, got ${JSON.stringify(made).slice(0, 400)} for ${out.text.slice(0, 300)}`);
      assert.match(JSON.stringify(made[0]), /let Tess[^"]*\(guest\) open /);
      assert.ok(!(await grantsOf(resource)).includes("usr_tess"), "the guest has access before anybody said yes");
    });
});

test("a file and a page ask, also through the Share of Files", async () => {
  const page = (await r.act("member", "artifact_publish", { title: "Notes", html: "<p>n</p>" })).json;
  const file = (await r.must("member", "files.create", { name: "Prices.md", folderId: folder.id, content: { text: "one" } })).file;
  const fileId = String(file.fileId ?? file.id);
  // Files lets only somebody who manages the file share it, so the Assistant is given that first
  await r.must("member", "access.share", { resource: { type: "file", id: fileId }, subject: { kind: "agent", id: r.assistant("member") }, level: "manage" });
  const ways: Record<string, () => Promise<ToolOut>> = {
    file: () => share({ resource: { type: "file", id: fileId }, subject: TESS, level: "view" }),
    "file, from Files": () => r.act("member", "files_share", { fileId, subject: TESS, level: "view" }),
    page: () => share({ resource: { type: "site", id: String(page?.artifactId ?? page?.siteId ?? page?.site?.siteId) }, subject: TESS, level: "view" }),
  };
  for (const [way, call] of Object.entries(ways)) {
    const { out, made } = await asked(call);
    assert.equal(made.length, 1, `${way}: ${out.text.slice(0, 400)}`);
    assert.match(JSON.stringify(made[0]), /let Tess[^"]*\(guest\) open the (file|page) /, way);
  }
  assert.ok(!(await grantsOf({ type: "file", id: fileId })).includes("usr_tess"));
});

test("the source of the project itself does not get around the question", async () => {
  const resource = { type: "project", id: things["project"]! };
  const { made } = await asked(() => share({ resource, subject: TESS, level: "edit", source: `project:${resource.id}` }));
  assert.equal(made.length, 1);
  assert.ok(!(await grantsOf(resource)).includes("usr_tess"));
});

test("everyone in the Space is asked about too", async () => {
  const mine = await r.must("owner", "projects.create", { type: "project", title: "Open house" });
  const { out, made } = await asked(() => r.act("owner", "access_share", { resource: { type: "folder", id: mine.folderId }, subject: { kind: "group", id: "grp_everyone" }, level: "view" }), "owner");
  assert.equal(made.length, 1, out.text.slice(0, 600));
  assert.match(JSON.stringify(made[0]), /let everyone in the Space open /);
});

test("what a person has already asks nothing; more than that asks", async () => {
  await r.must("member", "access.share", { resource: folder, subject: SANA, level: "edit" });
  for (const level of ["edit", "view"]) {
    const same = await asked(() => share({ resource: folder, subject: SANA, level }));
    assert.equal(same.made.length, 0, `${level}: ${JSON.stringify(same.made).slice(0, 300)}`);
  }
  const more = await asked(() => share({ resource: folder, subject: SANA, level: "manage" }));
  assert.equal(more.made.length, 1, more.out.text.slice(0, 300));
  const record = { type: "record", id: things["record"]! };
  await r.must("member", "access.share", { resource: record, subject: SANA, level: "edit" });
  const on = await asked(() => share({ resource: record, subject: SANA, level: "view", reshare: true }));
  assert.equal(on.made.length, 1, on.out.text.slice(0, 300));
});

test("a yes shares it, once", async () => {
  const resource = { type: "channel", id: things["channel"]! };
  const { made } = await asked(() => share({ resource, subject: SANA, level: "view" }));
  assert.equal(made.length, 1);
  await r.must("member", "tasks.act", { taskId: made[0]!.id, action: "approve" });
  for (let i = 0; i < 5; i++) await r.d.hooks?.pump?.();
  assert.ok((await grantsOf(resource)).includes("usr_sana"), "a yes did not share it");
});

test("a new project for the person alone asks nothing", async () => {
  const { out, made } = await asked(() => r.act("member", "projects_create", { type: "project", title: "Just me" }));
  assert.ok(out.ok, out.text.slice(0, 300));
  assert.equal(made.length, 0, JSON.stringify(made).slice(0, 400));
});

test("naming a guest as the lead of a project record opens nothing to them; the person's own lead still works", async () => {
  const settle = async (): Promise<void> => { for (let i = 0; i < 6; i++) await r.d.hooks?.pump?.(); };
  const made = await r.act("member", "records_create", { type: "project", fields: { title: "Quiet lead", lead: "usr_tess" } });
  assert.ok(made.ok, made.text.slice(0, 400));
  const later = await r.act("member", "records_create", { type: "project", fields: { title: "Lead later" } });
  await settle();
  const idOf = (o: ToolOut): string => String(o.json?.record?.id ?? o.json?.recordId ?? o.json?.id);
  await r.act("member", "records_update", { type: "project", recordId: idOf(later), patch: { lead: "usr_tess" } });
  await settle();
  const own = (await r.must("member", "records.create", { type: "project", fields: { title: "Own lead", lead: "usr_sana" } })).record;
  await settle();
  const folderOf = async (recordId: string): Promise<Thing> => ({ type: "folder", id: String((await r.must("member", "records.get", { type: "project", recordId })).record.fields.folder) });
  for (const o of [made, later]) {
    const grants = await grantsOf(await folderOf(idOf(o)), "owner");
    assert.ok(!grants.includes("usr_tess"), "the guest has the folder");
    assert.ok(grants.includes("usr_noah"), "the person it was made for does not have the folder");
  }
  assert.ok((await grantsOf(await folderOf(own.id))).includes("usr_sana"), "a lead the person wrote has the folder");
});

test("the person whose Assistant made the project record can open its folder", async () => {
  const made = await r.act("member", "records_create", { type: "project", fields: { title: "Mine to lead", lead: "usr_noah" } });
  for (let i = 0; i < 6; i++) await r.d.hooks?.pump?.();
  const id = String(made.json?.record?.id ?? made.json?.recordId ?? made.json?.id);
  const folderId = (await r.must("member", "records.get", { type: "project", recordId: id })).record.fields.folder;
  const file = await r.must("member", "files.create", { name: "Mine.md", folderId, content: { text: "x" } });
  assert.ok(file.file, "the person can put a file in it");
});

test("a calendar and a new channel ask with names", async () => {
  const cal = (await r.must("member", "calendar.create_calendar", { title: "Clinic hours" })).calendar;
  const shared = await asked(() => share({ resource: { type: "calendar", id: cal.id }, subject: TESS, level: "view" }));
  assert.equal(shared.made.length, 1, shared.out.text.slice(0, 400));
  assert.match(JSON.stringify(shared.made[0]), /let Tess[^"]*\(guest\) open the calendar Clinic hours/);
  const channel = await asked(() => r.act("member", "channels_create", { name: "deals", visibility: "invite", memberIds: ["usr_tess"] }));
  assert.equal(channel.made.length, 1, channel.out.text.slice(0, 400));
  assert.match(JSON.stringify(channel.made[0]), /make the channel #deals and add Tess[^"]*\(guest\)/);
});

test("a lead that a step of an automation wrote opens nothing to a guest when the Assistant wrote the step", async () => {
  const settle = async (): Promise<void> => { for (let i = 0; i < 12; i++) await r.d.hooks?.pump?.(); };
  const definition = (title: string): object => ({ triggers: [{ key: "manual" }], nodes: [{ id: "s", key: "records.create", input: { type: "project", fields: { title, lead: "usr_tess" } } }] });
  const run = async (id: string, title: string): Promise<void> => { await r.must("member", "automations.run", { automationId: id });
    // the folder is made by the work that follows the step, which takes its own time: wait for it, then let the rest come to rest, so a look at who has it is a look at the end
    for (const end = Date.now() + 20_000; Date.now() < end && !(await folderIn(title)); ) { await settle(); await new Promise((ok) => setTimeout(ok, 50)); }
    await settle();
  };
  const folderIn = async (title: string): Promise<unknown> => {
    const rows = (await r.must("member", "records.query", { type: "project", limit: 100 })).rows as Array<{ fields: Record<string, unknown> }>;
    return rows.find((x) => x.fields["title"] === title)?.fields["folder"];
  };
  const folderNamed = async (title: string): Promise<Thing> => {
    const folder = await folderIn(title);
    assert.ok(folder, `${title}: the step made the project and its folder`);
    return { type: "folder", id: String(folder) };
  };
  const out = await r.act("member", "automations_create", { name: "By the Assistant", definition: definition("Step of the Assistant") });
  assert.ok(out.ok, out.text.slice(0, 400));
  await run(String(out.json?.automation?.id ?? out.json?.automationId), "Step of the Assistant");
  assert.ok(!(await grantsOf(await folderNamed("Step of the Assistant"), "owner")).includes("usr_tess"), "the guest has the folder");
  const mine = await r.must("member", "automations.create", { name: "By hand", definition: definition("Step by hand") });
  await run(String(mine.automation?.id ?? mine.automationId), "Step by hand");
  assert.ok((await grantsOf(await folderNamed("Step by hand"), "owner")).includes("usr_tess"), "a lead the person wrote in their own step has the folder");
});

test("a share only an admin can make brings no card, through the Share of Files as through the other", async () => {
  const file = (await r.must("member", "files.create", { name: "Rota.md", folderId: folder.id, content: { text: "one" } })).file;
  const fileId = String(file.fileId ?? file.id);
  await r.must("member", "access.share", { resource: { type: "file", id: fileId }, subject: { kind: "agent", id: r.assistant("member") }, level: "manage" });
  const everyone = { kind: "group", id: "grp_everyone" };
  const ways: Record<string, () => Promise<ToolOut>> = {
    access_share: () => share({ resource: { type: "file", id: fileId }, subject: everyone, level: "view" }),
    files_share: () => r.act("member", "files_share", { fileId, subject: everyone, level: "view" }),
  };
  for (const [way, call] of Object.entries(ways)) {
    const { out, made } = await asked(call);
    assert.equal(made.length, 0, `${way} asked for a yes that could not work: ${JSON.stringify(made).slice(0, 300)}`);
    assert.match(out.text, /admin/i, way);
  }
});
