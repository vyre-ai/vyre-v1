// A fresh start of a Space's agents, the deleting: a backup first, then every agent, chat and channel goes for good, and roles, people and files stay. Tried on a made-up company, one person half way in.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { bootHour, invite, join } from "./support/member-hour.ts";
import type { Hour, Person } from "./support/member-hour.ts";

let h: Hour;
let bea: Person, cal: Person, ada: Person;
const key = () => globalThis.crypto.randomUUID();
const said = (r: unknown): string => String((r as { error?: { message?: string } }).error?.message);
const RUN = "agents.fresh_start.run";
let fileId = "";
let deskId = "";
/** the folder of an agent nobody kept anything in, one below it, and the guide Vyre wrote in it */
let emptyFolder = "";
let below = "";
let guideId = "";
let space = "";

const names = async (p: Person): Promise<string[]> =>
  ((await p.call("agents.list", {})).agents as { name: string }[]).map((a) => a.name);
/** rows left in the Space's own database, read as the disk has them */
function left(table: string): number {
  const db = new DatabaseSync(path.join(h.dir, "modules.db"), { readOnly: true });
  try {
    return Number((db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n);
  } finally {
    db.close();
  }
}

before(async () => {
  h = await bootHour("freshrun", { keepDir: true });
  bea = h.person("Bea", "bea", "bea@firm.test", "bea horse battery staple 9");
  cal = h.person("Cal", "cal", "cal@firm.test", "cal horse battery staple 9");
  ada = h.person("Ada", "ada", "ada@firm.test", "ada horse battery staple 9");
  for (const p of [bea, ada]) await join(h, p, await invite(h, p.email), { device: "web" });
  await invite(h, cal.email); // half way: invited, never came in
  await h.owner.call("access.roles.assign", { subject: { kind: "person", id: ada.personId }, roleId: "rol_admin" });
  const made = await bea.call("agents.create", { name: "Desk", role: "Help.", sharing: "me", idempotencyKey: key() });
  const agentId = (deskId = made.agent.agentId as string);
  await bea.call("agents.set_chief", { agentId, idempotencyKey: key() });
  const helper = await h.owner.call("agents.create", { name: "Helper", role: "Help.", sharing: "everyone", idempotencyKey: key() });
  emptyFolder = /"(fld_[a-z0-9]+)"/.exec(JSON.stringify(await h.owner.call("agents.get", { agentId: helper.agent.agentId })))![1]!;
  below = (await h.owner.call("files.folder.create", { parentId: emptyFolder, name: "Clients", idempotencyKey: key() })).folder.folderId as string;
  const inside = (await h.owner.call("files.list", { folder: emptyFolder })).files as { fileId: string; name: string }[];
  guideId = inside.find((x) => x.name === "AGENT.md")!.fileId;
  const folder = /"(fld_[a-z0-9]+)"/.exec(JSON.stringify(await bea.call("agents.get", { agentId })))![1]!;
  const f = await bea.call("files.create", { folderId: folder, name: "plan.md", content: { text: "Bea's plan" }, idempotencyKey: key() });
  fileId = (f.file.fileId ?? f.file.id) as string;
  space = (await h.owner.call("agents.fresh_start.preview", {})).space as string;
});
after(async () => {
  const dir = h?.dir;
  await h?.stop();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

test("nobody but the owner starts it, and it refuses another Space's name", async () => {
  for (const p of [bea, ada]) {
    const r = await p.attempt(RUN, { space, confirm: true, idempotencyKey: key() });
    assert.equal(r.ok, false);
    assert.match(JSON.stringify(r), /role_lacks_permission|no_grant/);
  }
  const wrong = await h.owner.attempt(RUN, { space: "spc_000000000000000000000000", confirm: true, idempotencyKey: key() });
  assert.equal(wrong.ok, false);
  assert.match(said(wrong), /another Space/);
  assert.deepEqual(await names(bea).then((n) => n.includes("Desk")), true);
});

test("without a backup that worked, nothing goes", async () => {
  // the place for backups worked when it was chosen, then a file stands where the folder was: nothing can be written in it
  const place = path.join(h.dir, "lost-place");
  await h.owner.call("backup.config_set", { target: { kind: "local", path: path.join(place, "backups") }, schedule: "0 3 * * *", enabled: true });
  rmSync(place, { recursive: true, force: true });
  writeFileSync(place, "x");
  const r = await h.owner.attempt(RUN, { space, confirm: true, idempotencyKey: key() });
  assert.equal(r.ok, false);
  assert.match(said(r), /backup/i);
  assert.ok((await names(bea)).includes("Desk"));
});

test("after a backup every agent and chat is gone for good, the Chief of Staff too, and the file is still Bea's", async () => {
  await h.owner.call("backup.config_set", { target: { kind: "local", path: path.join(h.dir, "kept-backups") }, schedule: "0 3 * * *", enabled: true });
  const chat = await bea.call("chat.start", { kind: "chat", agentIds: [deskId] });
  assert.ok(chat);
  const press = Promise.all([1, 2].map(() => h.owner.call(RUN, { space, confirm: true, idempotencyKey: key() })));
  // while the backup still runs: this agent is younger than the press, so it stays and keeps its folder
  const mid = await ada.call("agents.create", { name: "Meanwhile", role: "Help.", sharing: "me", idempotencyKey: key() });
  const both = await press;
  assert.deepEqual(both.map((o) => o.started).sort(), [false, true], "two presses at once start it once");
  const out = both.find((o) => o.started === true)!;
  const keptIn = (await bea.call("files.get", { fileId })).file.folderId as string;
  // a save that comes too late is refused and said, never taken and lost
  for (const folderId of [emptyFolder, below]) {
    const late = await h.owner.attempt("files.create", { folderId, name: "late.md", content: { text: "too late" }, idempotencyKey: key() });
    assert.equal(late.ok, false, "nothing is taken into a folder that goes");
    assert.match(said(late), /Trash/);
  }
  // nor can anybody bring such a folder back and save in it, by its id or by moving it out
  for (const folderId of [emptyFolder, below]) {
    assert.equal((await h.owner.attempt("files.folder.restore", { folderId })).ok, false, "a folder that goes is not brought back");
    assert.equal((await h.owner.attempt("files.folder.move", { folderId, toParentId: keptIn })).ok, false, "nor moved out");
  }
  assert.equal((await h.owner.attempt("files.write", { fileId: guideId, content: { text: "too late" } })).ok, false);
  // the folder Bea kept a file in is hers now: what she saves in it stays
  const more = await bea.call("files.create", { folderId: keptIn, name: "more.md", content: { text: "Bea's second plan" }, idempotencyKey: key() });
  // Ada is half way in her first start: the agent she makes now is younger than the press and stays
  await ada.call("agents.create", { name: "New one", role: "Help.", sharing: "me", idempotencyKey: key() });
  // the owner looks while it runs: the list answers, says what is left, and does not say it is done
  const running = (await h.owner.call("agents.fresh_start.preview", {})).last;
  assert.equal(running.backupId, out.backupId);
  assert.equal("doneAt" in running, false, "not done yet");
  assert.ok(running.agentsLeft + running.chatsLeft > 0, "something of the old is left");
  // the server stops in the middle and the job finds its place again
  const stepAt = left("agents_fresh_start WHERE doneAt IS NULL");
  await h.restart();
  assert.equal(stepAt, 1, "it was still at work when the server stopped");
  const until = Date.now() + 60_000;
  while (left("agents_fresh_start WHERE doneAt IS NULL") > 0 && Date.now() < until) await new Promise((r) => setTimeout(r, 250));
  assert.equal(left("agents_fresh_start WHERE doneAt IS NOT NULL"), 1, "the job is done");
  const seen = (await h.owner.call("agents.fresh_start.preview", {})).last;
  assert.equal(seen.backupId, out.backupId);
  assert.ok(seen.doneAt >= seen.startedAt, "the owner's screen can say it is done");
  assert.deepEqual([seen.agentsLeft, seen.chatsLeft], [0, 0], "the two new agents are not counted as old ones");
  assert.deepEqual((await names(ada)).sort(), ["Meanwhile", "New one"]);
  assert.match(JSON.stringify(await ada.call("agents.get", { agentId: mid.agent.agentId })), /"fld_[a-z0-9]+"/, "it keeps its folder");
  assert.equal(left("agents_agent"), 2);
  for (const t of ["chat_thread", "chat_message", "chat_channel"]) assert.equal(left(`${t} WHERE createdAt <= (SELECT at FROM agents_fresh_start)`), 0, t);
  assert.equal(left("tasks_core"), 0, "the owner said yes once and is asked nothing more");
  assert.ok(JSON.stringify(await h.owner.call("backup.list", {})).includes(out.backupId as string), "the backup is kept");
  assert.match(JSON.stringify(await bea.call("files.read", { fileId })), /Bea's plan/);
  assert.match(JSON.stringify(await bea.call("files.read", { fileId: more.file.fileId ?? more.file.id })), /Bea's second plan/);
});

test("a restart brings nothing back", async () => {
  await h.restart();
  assert.deepEqual(await names(bea), []);
  assert.deepEqual((await names(ada)).sort(), ["Meanwhile", "New one"]);
});
