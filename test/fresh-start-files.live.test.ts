// A fresh start of a Space's agents, the files: before any agent goes, every file people kept in an agent's folder is brought to one folder per person, open to exactly the people who could open it.
// The printout comes first and changes nothing. Read here as each person's own app reads it.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { bootHour, invite, join } from "./support/member-hour.ts";
import type { Hour, Person } from "./support/member-hour.ts";

let h: Hour;
let bea: Person, cal: Person, dan: Person;
const key = () => globalThis.crypto.randomUUID();
/** every file put into an agent's folder by a person: its id and its words */
const kept = new Map<string, string>();
const agents: { id: string; folder: string; name: string }[] = [];

async function agent(who: Person, name: string, sharing: "me" | "everyone"): Promise<{ id: string; folder: string; name: string }> {
  const made = (await who.call("agents.create", { name, role: "Help.", sharing, idempotencyKey: key() })) as { agent: { agentId: string } };
  const id = made.agent.agentId;
  const folder = /"(fld_[a-z0-9]+)"/.exec(JSON.stringify([made, await who.call("agents.get", { agentId: id })]))![1]!;
  const a = { id, folder, name };
  agents.push(a);
  return a;
}
async function put(who: Person, folderId: string, name: string, text: string): Promise<string> {
  const made = (await who.call("files.create", { folderId, name, content: { text }, idempotencyKey: key() })) as { file: { fileId?: string; id?: string } };
  const id = (made.file.fileId ?? made.file.id)!;
  kept.set(id, text);
  return id;
}
const share = (who: Person, type: "agent" | "folder" | "file", id: string, to: Person, level: string) =>
  who.call("access.share", { resource: { type, id }, subject: { kind: "person", id: to.personId }, level, idempotencyKey: key() });
/** who can read each kept file today, and what they read */
async function whoReads(): Promise<Record<string, Record<string, string>>> {
  const out: Record<string, Record<string, string>> = {};
  for (const id of kept.keys()) {
    out[id] = {};
    for (const p of [h.owner, bea, cal, dan]) {
      const r = await p.attempt("files.read", { fileId: id });
      out[id]![p.label] = r.ok ? "reads" : "refused";
      if (r.ok) assert.ok(JSON.stringify(r.data).includes(kept.get(id)!), `${p.label} reads the words of ${id}`);
    }
  }
  return out;
}

before(async () => {
  h = await bootHour("freshfiles");
  bea = h.person("Bea", "bea", "bea@firm.test", "bea horse battery staple 9");
  cal = h.person("Cal", "cal", "cal@firm.test", "cal horse battery staple 9");
  dan = h.person("Dan", "dan", "dan@firm.test", "dan horse battery staple 9");
  for (const p of [bea, cal, dan]) await join(h, p, await invite(h, p.email), { device: "web" });

  const alone = await agent(bea, "Diary", "me");
  await put(bea, alone.folder, "plan.md", "words only Bea wrote");
  // open to Cal only because the agent was shared with Cal
  const some = await agent(bea, "Desk", "me");
  await share(bea, "agent", some.id, cal, "use");
  await put(bea, some.folder, "plan.md", "words for Bea and Cal");
  // a folder inside, and one file shared by itself with Dan
  const sub = (await bea.call("files.folder.create", { parentId: some.folder, name: "Clients", idempotencyKey: key() })) as { folder: { folderId: string } };
  const single = await put(bea, sub.folder.folderId, "offer.md", "words Dan was given too");
  await share(bea, "file", single, dan, "view");
  const all = await agent(h.owner, "Helper", "everyone");
  await put(h.owner, all.folder, "shared.md", "words for the whole company");
});
after(async () => {
  await h?.stop();
});

test("the made-up company is what the rest relies on: the shared agent opens its folder to Cal, and Dan reads one file only", async () => {
  const now = await whoReads();
  const of = (text: string) => now[[...kept].find(([, t]) => t === text)![0]]!;
  assert.equal(of("words only Bea wrote")["Cal"], "refused");
  assert.equal(of("words for Bea and Cal")["Cal"], "reads");
  assert.equal(of("words for Bea and Cal")["Dan"], "refused");
  assert.equal(of("words Dan was given too")["Dan"], "reads");
});

test("the printout names where every kept file goes, and changes nothing", async () => {
  const before = await whoReads();
  const plan = (await h.owner.call("agents.fresh_start.preview", {})) as { agents: { go: number }; files: { fileId: string; from?: string; to?: string }[] };
  for (const id of kept.keys()) {
    const f = plan.files.find((x) => x.fileId === id);
    assert.ok(f, `${id} is in the printout`);
    // the owner of the company is told that a file moves, never the name of one they may not open
    if (before[id]![h.owner.label] === "reads") assert.ok(f.from && f.to && f.to !== f.from, `${id} says where it goes`);
    else assert.deepEqual([f.from, f.to], [undefined, undefined], `${id} keeps its name to itself`);
  }
  assert.ok(!plan.files.some((f) => /\/(AGENT\.md|agent\.toml)$/.test(f.from ?? "")), "an agent's own instructions do not come along");
  assert.ok(plan.agents.go >= agents.length);
  assert.deepEqual(await whoReads(), before);
  for (const a of agents) assert.equal((await h.owner.attempt("agents.get", { agentId: a.id })).ok || a.name !== "Helper", true, `${a.name} is still there`);
});

test("a file shared by itself shows its own name only: not the private agent, not the folder around it, not that others lie beside it", async () => {
  const secret = await agent(bea, "SecretAgent", "me");
  const sub = (await bea.call("files.folder.create", { parentId: secret.folder, name: "Divorce from Carl", idempotencyKey: key() })) as { folder: { folderId: string } };
  // one of the same name that was thrown away, and one more nobody else was given
  const thrown = await put(bea, sub.folder.folderId, "invoice.md", "words Bea threw away");
  await bea.call("files.delete", { fileId: thrown, idempotencyKey: key() });
  kept.delete(thrown);
  const one = await put(bea, sub.folder.folderId, "invoice.md", "words the owner was given");
  await put(bea, sub.folder.folderId, "letter.md", "words only Bea has");
  await share(bea, "file", one, h.owner, "view");
  const read = async () => (await h.owner.call("agents.fresh_start.preview", {})) as { files: { fileId: string; from?: string; to?: string }[] };
  const plan = await read();
  const f = plan.files.find((x) => x.fileId === one)!;
  assert.deepEqual([f.from, f.to], ["invoice.md", "Bea's files from agents/…/invoice.md"]);
  assert.doesNotMatch(JSON.stringify(plan), /SecretAgent|Divorce|letter/);
  // the owner may open this folder, so its whole way is told
  const own = plan.files.find((x) => x.fileId === [...kept].find(([, t]) => t === "words for the whole company")![0])!;
  assert.match(own.from!, /^[^/…]+\/shared\.md$/);
  assert.ok(own.to!.endsWith(`/${own.from}`), own.to);
  // the folder is opened to the owner, the agent's own folder is not: still nothing of the agent
  await share(bea, "folder", sub.folder.folderId, h.owner, "view");
  assert.doesNotMatch(JSON.stringify(await read()), /SecretAgent/);
});

test("only the Space's owner may read it", async () => {
  const r = await bea.attempt("agents.fresh_start.preview", {});
  assert.equal(r.ok, false);
  assert.match(String((r as { error?: Error }).error?.message), /Only the owner of this Space can start fresh/);
});
