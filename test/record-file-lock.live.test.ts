// An agent names a file in a record. The record's folder is open to everybody who opens the record, so only a file the agent wrote itself, from things those people may open, goes in there. Every other file stays where it
// was, and the agent hears it in the answer to its call.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { bootReach, PEOPLE, type Reach, type Step, type ToolOut } from "./support/reach-kit.ts";

let r: Reach;
let n = 0;
let personal = "";
before(async () => {
  r = await bootReach();
  const fields = [
    { key: "name", type: "text", title: "Name" },
    { key: "papers", type: "files", title: "Papers" },
  ];
  const def = { title: "Claim", plural: "Claims", icon: "table", titleField: "name", fields };
  await r.must("owner", "schema.apply", { ops: [{ op: "type.create", type: "claim", def }] });
  const roots = (await r.must("owner", "files.tree", {})).roots as Array<{ key: string; folderId: string }>;
  personal = roots.find((x) => x.key === "personal")!.folderId;
  await settle();
});
after(async () => {
  await r?.stop();
});

const STAYS = /stays private/;
const settle = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await r.d.hooks?.pump?.();
};
/** A file in the owner's own folder that nobody else can open. */
const secret = async (): Promise<string> =>
  (await r.must("owner", "files.create", { folderId: personal, name: `secret${++n}.md`, content: { text: "zqsecret" } })).file.fileId as string;
/** A record for the company alone. */
const claimAtHome = async (): Promise<string> => (await r.must("owner", "records.create", { type: "claim", fields: { name: `Claim ${++n}` } })).record.id as string;
/** A record the guest may edit. */
const claim = async (): Promise<string> => {
  const recordId = await claimAtHome();
  await r.must("owner", "access.share", { resource: { type: "record", id: recordId }, subject: { kind: "person", id: PEOPLE.guest }, level: "edit" });
  await settle();
  return recordId;
};
const opens = async (who: "member" | "guest", fileId: string): Promise<boolean> => (await r.as(who, "files.read", { fileId })).status === 200;
const write = (text = "Our offer: 100"): Step => ({ k: "make", tool: "files_create", input: () => ({ folderId: personal, name: `offer${++n}.md`, content: { text } }) });
const madeId = (got: Record<string, ToolOut>): string => got["make"]!.json.file.fileId as string;
const name = (recordId: string, file: (got: Record<string, ToolOut>) => string): Step => ({
  k: "name",
  tool: "records_update",
  input: (got) => ({ type: "claim", recordId, patch: { papers: [file(got)] } }),
});
const run = async (steps: Step[]): Promise<Record<string, ToolOut>> => {
  const out = await r.chain("owner", steps);
  await settle();
  for (const s of steps) assert.equal(out[s.k]?.ok, true, `${s.k}: ${out[s.k]?.text.slice(0, 400)}`);
  return out;
};

test("a private file an agent names in a record stays closed, and the agent is told", async () => {
  const [fileId, recordId] = [await secret(), await claim()];
  const out = await run([name(recordId, () => fileId)]);
  assert.equal(await opens("guest", fileId), false);
  assert.equal(await opens("member", fileId), false);
  assert.match(out["name"]!.text, STAYS);
  assert.match(out["name"]!.text, /Tess/, "it says who could open it there");
});

test("a file the agent wrote itself opens with the record, and nothing is said", async () => {
  const recordId = await claimAtHome();
  const out = await run([write(), name(recordId, madeId)]);
  assert.equal(await opens("member", madeId(out)), true);
  assert.doesNotMatch(out["name"]!.text, STAYS);
});

test("a file the agent wrote itself stays closed when a guest could open it there", async () => {
  const recordId = await claim();
  const out = await run([write(), name(recordId, madeId)]);
  assert.equal(await opens("guest", madeId(out)), false);
  assert.match(out["name"]!.text, STAYS);
});

/** Olivia says yes to everything that waits for her. */
const sayYes = async (): Promise<number> => {
  const all = (await r.must("owner", "tasks.list", { scope: "all", limit: 500 })).tasks as Array<{ id: string; kind: string; state: string }>;
  const open = all.filter((t) => t.kind === "approve" && !["done", "dropped", "canceled"].includes(t.state));
  for (const t of open) await r.must("owner", "tasks.act", { taskId: t.id, action: "approve" });
  await settle();
  return open.length;
};

test("written after it read something private, it stays closed, also when a person said yes to the writing", async () => {
  const [fileId, recordId] = [await secret(), await claim()];
  const thread = (await r.must("owner", "chat.start", { kind: "chat", agentIds: [r.assistant("owner")] })).thread.threadId as string;
  const made = await r.chain("owner", [write(), { k: "read", tool: "files_read", input: () => ({ fileId }) }], undefined, undefined, thread);
  assert.equal(made["read"]?.ok, true, made["read"]?.text);
  const own = madeId(made);
  // either step may wait for a person first: the closed words are a question of their own
  const again: Step = { k: "again", tool: "files_write", input: () => ({ fileId: own, content: { text: "zqsecret" } }) };
  for (const step of [again, name(recordId, () => own)]) {
    const out = await r.chain("owner", [step], undefined, undefined, thread);
    if (out[step.k]?.ok !== true) assert.ok((await sayYes()) > 0, `${step.k}: ${out[step.k]?.text.slice(0, 400)}`);
    else if (step.k === "name") assert.match(out["name"]!.text, STAYS);
  }
  await settle();
  // both really happened, so it is the lock that keeps the guest out
  assert.match(JSON.stringify(await r.must("owner", "files.read", { fileId: own })), /zqsecret/);
  assert.match(JSON.stringify(await r.must("owner", "records.get", { type: "claim", recordId })), new RegExp(own));
  assert.equal(await opens("guest", own), false);
});

test("written in another chat, it stays closed", async () => {
  const recordId = await claim();
  const made = await run([write()]);
  const out = await run([name(recordId, () => madeId(made))]);
  assert.equal(await opens("guest", madeId(made)), false);
  assert.match(out["name"]!.text, STAYS);
});

const changes: Record<string, (fileId: string) => Step> = {
  "a new name": (fileId) => ({ k: "change", tool: "files_rename", input: () => ({ fileId, name: `zqsecret${++n}.md` }) }),
  "a comment": (fileId) => ({ k: "change", tool: "files_comments_add", input: () => ({ fileId, anchor: { kind: "file" }, text: "zqsecret", idempotencyKey: `comment-${++n}` }) }),
};
for (const [what, change] of Object.entries(changes))
  test(`${what} given in another chat closes the agent's file, and the guest never reads it`, async () => {
    const recordId = await claim();
    const thread = (await r.must("owner", "chat.start", { kind: "chat", agentIds: [r.assistant("owner")] })).thread.threadId as string;
    const own = madeId(await r.chain("owner", [write()], undefined, undefined, thread));
    await run([change(own)]);
    const out = await r.chain("owner", [name(recordId, () => own)], undefined, undefined, thread);
    await settle();
    assert.equal(await opens("guest", own), false);
    assert.match(out["name"]!.text, STAYS);
  });

test("a copy of a private file is not the agent's own", async () => {
  const [fileId, recordId] = [await secret(), await claim()];
  const copies = (await r.must("owner", "files.folder.create", { parentId: personal, name: `Copies ${++n}` })).folder.folderId as string;
  const out = await run([{ k: "make", tool: "files_copy", input: () => ({ fileId, toFolderId: copies }) }, name(recordId, madeId)]);
  assert.equal(await opens("guest", madeId(out)), false);
  assert.match(out["name"]!.text, STAYS);
});

test("a person's words added to the agent's file close it again", async () => {
  const recordId = await claim();
  const thread = (await r.must("owner", "chat.start", { kind: "chat", agentIds: [r.assistant("owner")] })).thread.threadId as string;
  const made = await r.chain("owner", [write()], undefined, undefined, thread);
  await r.must("owner", "files.write", { fileId: madeId(made), content: { text: "zqsecret" } });
  const out = await r.chain("owner", [name(recordId, () => madeId(made))], undefined, undefined, thread);
  await settle();
  assert.equal(await opens("guest", madeId(made)), false);
  assert.match(out["name"]!.text, STAYS);
});

test("a new record with a private file in it is held to the same", async () => {
  const fileId = await secret();
  const out = await run([{ k: "name", tool: "records_create", input: () => ({ type: "claim", fields: { name: `Claim ${++n}`, papers: [fileId] } }) }]);
  assert.equal(await opens("member", fileId), false);
  assert.match(out["name"]!.text, STAYS);
});

test("a file its person uploaded opens with the record once the agent moves it there and the person says yes", async () => {
  const [fileId, recordId] = [await secret(), await claim()];
  await run([name(recordId, () => fileId)]);
  const move: Step = { k: "move", tool: "files_move", input: (got) => ({ fileId, toFolderId: got["folder"]!.json.folderId }) };
  const out = await r.chain("owner", [{ k: "folder", tool: "projects_files_folder", input: () => ({ recordId }) }, move]);
  assert.equal(out["folder"]?.ok, true, out["folder"]?.text.slice(0, 400));
  assert.equal(await opens("guest", fileId), false, "closed while the question waits");
  assert.ok((await sayYes()) > 0, `the move asks first: ${out["move"]?.text.slice(0, 400)}`);
  assert.equal(await opens("member", fileId), true);
  assert.equal(await opens("guest", fileId), true);
});

test("a person's own hand still files it with the record", async () => {
  const [fileId, recordId] = [await secret(), await claim()];
  await r.must("owner", "records.update", { type: "claim", recordId, patch: { papers: [fileId] } });
  await settle();
  assert.equal(await opens("guest", fileId), true);
});
