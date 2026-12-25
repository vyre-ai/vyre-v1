// A fresh start of a Space's agents, the file move: what people kept in an agent's folder is brought to one folder per person, and exactly the people who could read or change a file before still can, nobody else.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { bootHour, invite, join } from "./support/member-hour.ts";
import type { Hour, Person } from "./support/member-hour.ts";

let h: Hour;
let bea: Person, cal: Person, dan: Person, ada: Person, eve: Person;
const key = () => globalThis.crypto.randomUUID();
/** every file a person put into an agent's folder: its words by its id */
const kept = new Map<string, string>();
const folders: Record<string, string> = {};
const FOREVER = 4_000_000_000_000;

async function agentFolder(agentId: string, who: Person): Promise<string> {
  return /"(fld_[a-z0-9]+)"/.exec(JSON.stringify(await who.call("agents.get", { agentId })))![1]!;
}
async function agent(who: Person, name: string, sharing: "me" | "everyone"): Promise<string> {
  const made = await who.call("agents.create", { name, role: "Help.", sharing, idempotencyKey: key() });
  const id = made.agent.agentId as string;
  folders[name] = await agentFolder(id, who);
  return id;
}
async function put(who: Person, folderId: string, name: string, text: string): Promise<string> {
  const made = await who.call("files.create", { folderId, name, content: { text }, idempotencyKey: key() });
  const id = (made.file.fileId ?? made.file.id) as string;
  kept.set(id, text);
  return id;
}
const share = (who: Person, type: "agent" | "file", id: string, to: Person, level: string, conditions?: Record<string, unknown>) =>
  who.call("access.share", { resource: { type, id }, subject: { kind: "person", id: to.personId }, level, ...(conditions ? { conditions } : {}), idempotencyKey: key() });

/** what each person can do with each kept file, tried as their own app tries it */
async function reach(): Promise<Record<string, Record<string, string>>> {
  const out: Record<string, Record<string, string>> = {};
  for (const [id, text] of kept) {
    out[text] = {};
    for (const p of [h.owner, bea, cal, dan, ada, eve]) {
      const r = await p.attempt("files.read", { fileId: id });
      if (r.ok) assert.ok(JSON.stringify(r.data).includes(text), `${p.label} reads the words "${text}"`);
      const w = await p.attempt("files.write", { fileId: id, content: { text } });
      out[text]![p.label] = `${r.ok ? "reads" : "no"}${w.ok ? ", writes" : ""}`;
    }
  }
  return out;
}
let was: Record<string, Record<string, string>>;

before(async () => {
  h = await bootHour("freshmove", { keepDir: true });
  bea = h.person("Bea", "bea", "bea@firm.test", "bea horse battery staple 9");
  cal = h.person("Cal", "cal", "cal@firm.test", "cal horse battery staple 9");
  dan = h.person("Dan", "dan", "dan@firm.test", "dan horse battery staple 9");
  ada = h.person("Ada", "ada", "ada@firm.test", "ada horse battery staple 9");
  eve = h.person("Eve", "eve", "eve@firm.test", "eve horse battery staple 9");
  for (const p of [bea, cal, dan, ada, eve]) await join(h, p, await invite(h, p.email), { device: "web" });
  await h.owner.call("access.roles.assign", { subject: { kind: "person", id: ada.personId }, roleId: "rol_admin" });

  await agent(bea, "Diary", "me");
  await put(bea, folders["Diary"]!, "plan.md", "words only Bea wrote");
  const desk = await agent(bea, "Desk", "me");
  await share(bea, "agent", desk, cal, "use");
  await share(bea, "agent", desk, eve, "edit", { expiresAt: FOREVER });
  await put(bea, folders["Desk"]!, "plan.md", "words for Bea, Cal and Eve");
  const sub = await bea.call("files.folder.create", { parentId: folders["Desk"], name: "Clients", idempotencyKey: key() });
  await share(bea, "file", await put(bea, sub.folder.folderId, "offer.md", "words Dan was given too"), dan, "view");
  await agent(h.owner, "Helper", "everyone");
  await put(h.owner, folders["Helper"]!, "shared.md", "words for the whole company");
  // a helper of a project: its folder is open to who may open the project
  const project = await bea.call("projects.create", { type: "project", title: "Closed case", idempotencyKey: key() });
  const projectId = (project.projectId ?? project.project.projectId) as string;
  await bea.call("projects.members.set", { projectId, principal: dan.personId, role: "member" });
  const mate = await bea.call("projects.teammates.create", { projectId, name: "Clerk", role: "member", idempotencyKey: key() });
  folders["Clerk"] = await agentFolder(mate.teammate.agentId, bea);
  await put(bea, folders["Clerk"]!, "case.md", "words of the project");
  was = await reach();
});
after(async () => {
  const dir = h?.dir;
  await h?.stop();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

test("the made-up company says something: some read, some write, some neither", () => {
  assert.equal(was["words only Bea wrote"]!["Ada"], "no");
  assert.equal(was["words for Bea, Cal and Eve"]!["Cal"], "reads");
  assert.equal(was["words for Bea, Cal and Eve"]!["Eve"], "reads, writes");
  assert.equal(was["words for Bea, Cal and Eve"]!["Ada"], "no");
  assert.equal(was["words Dan was given too"]!["Dan"], "reads");
  assert.match(was["words for the whole company"]!["Cal"]!, /reads/);
});

test("only the owner of the Space moves them", async () => {
  for (const p of [bea, ada]) {
    const r = await p.attempt("agents.fresh_start.move_files", { idempotencyKey: key() });
    assert.equal(r.ok, false);
  }
  assert.deepEqual(await reach(), was);
});

test("every file is in its person's folder, and the same people read and change it", async () => {
  const out = await h.owner.call("agents.fresh_start.move_files", { idempotencyKey: key() });
  assert.ok(out.folders >= 4, JSON.stringify(out));
  assert.deepEqual(await reach(), was);
  // the folder itself moved, so its id is the same and its parent is the person's folder
  const place = async (who: Person, folderId: string) => JSON.stringify(await who.call("files.folder.get", { folderId }));
  assert.match(await place(bea, folders["Diary"]!), /Bea's files from agents/);
  assert.match(await place(bea, folders["Desk"]!), /Bea's files from agents/);
});

test("a second press moves nothing twice", async () => {
  const again = await h.owner.call("agents.fresh_start.move_files", { idempotencyKey: key() });
  assert.equal(again.folders, 0);
  assert.deepEqual(await reach(), was);
});

test("deleting an agent afterwards takes none of the files, and a restart opens or closes nothing", async () => {
  const list = await bea.call("agents.list", {});
  const desk = (list.agents as { agentId: string; name: string }[]).find((a) => a.name === "Desk")!;
  await bea.call("agents.delete", { agentId: desk.agentId });
  await bea.call("agents.delete_for_good", { agentId: desk.agentId });
  await h.restart();
  assert.deepEqual(await reach(), was);
});
