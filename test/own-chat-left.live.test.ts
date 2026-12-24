// An offer an agent writes in a chat where a second person is, or was, stays closed to a colleague who opens the customer record it is filed in. The words of that second person do too.
// The owner says yes to every question here, so what stays closed is the lock and not the question. Found by tester.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { bootReach, type Reach, type Step } from "./support/reach-kit.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
let r: Reach;
let n = 0;
let personal = "";
const settle = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await r.d.hooks?.pump?.();
};
before(async () => {
  r = await bootReach();
  const fields = [{ key: "name", type: "text", title: "Name" }, { key: "papers", type: "files", title: "Papers" }];
  await r.must("owner", "schema.apply", { ops: [{ op: "type.create", type: "claim", def: { title: "Claim", plural: "Claims", icon: "table", titleField: "name", fields } }] });
  personal = ((await r.must("owner", "files.tree", {})).roots as Any[]).find((x) => x.key === "personal").folderId;
  await settle();
});
after(async () => {
  await r?.stop();
});
const chat = async (): Promise<string> => (await r.must("owner", "chat.start", { kind: "chat", agentIds: [r.assistant("owner")] })).thread.threadId;
const claim = async (): Promise<string> => (await r.must("owner", "records.create", { type: "claim", fields: { name: `Claim ${++n}` } })).record.id;
const step = async (th: string, tool: string, input: Record<string, unknown>): Promise<void> => {
  const s: Step = { k: "x", tool, input: () => input };
  await r.chain("owner", [s], undefined, undefined, th);
  await settle();
  const open = ((await r.must("owner", "tasks.list", { scope: "all", limit: 500 })).tasks as Any[]).filter((t) => t.kind === "approve" && !["done", "dropped", "canceled"].includes(t.state));
  for (const t of open) await r.must("owner", "tasks.act", { taskId: t.id, action: "approve" });
  await settle();
};
const write = async (th: string): Promise<string> => {
  const name = `offer${++n}.md`;
  await step(th, "files_create", { folderId: personal, name, content: { text: "Our offer: 100" } });
  const id = ((await r.must("owner", "files.list", { folder: personal, limit: 200 })).files as Any[]).find((f) => f.name === name)?.fileId;
  assert.ok(id, "the offer was written");
  return id;
};
/** Files the offer in a record the colleague opens. Does the offer open to the colleague as well? */
const opensFromRecord = async (th: string, fileId: string): Promise<boolean> => {
  const recordId = await claim();
  await step(th, "records_update", { type: "claim", recordId, patch: { papers: [fileId] } });
  assert.match(JSON.stringify(await r.must("owner", "records.get", { type: "claim", recordId })), new RegExp(fileId), "the record names the file");
  assert.equal((await r.as("member", "records.get", { type: "claim", recordId })).status, 200, "the colleague opens the record");
  return (await r.as("member", "files.read", { fileId })).status === 200;
};
const miaWrites = async (th: string): Promise<void> => {
  await r.must("owner", "threads.members.add", { threadId: th, personId: "usr_mia" });
  await r.must("usr_mia", "chat.post", { threadId: th, body: "Between us: zqsecret, I leave in March" });
};
const miaLeaves = async (th: string): Promise<void> => {
  await r.must("owner", "threads.members.remove", { threadId: th, personId: "usr_mia" });
  await settle();
};

test("nobody else was ever in the chat: the offer opens", async () => {
  const th = await chat();
  assert.equal(await opensFromRecord(th, await write(th)), true);
});
test("a second person is in the chat: the offer stays closed", async () => {
  const th = await chat();
  await miaWrites(th);
  assert.equal(await opensFromRecord(th, await write(th)), false);
});
test("a second person was taken out before the offer was written: it stays closed", async () => {
  const th = await chat();
  await miaWrites(th);
  await miaLeaves(th);
  assert.equal(await opensFromRecord(th, await write(th)), false);
});
test("a second person was taken out after the offer was written: it stays closed", async () => {
  const th = await chat();
  await miaWrites(th);
  const id = await write(th);
  await miaLeaves(th);
  assert.equal(await opensFromRecord(th, id), false);
});
test("the words of somebody taken out of the chat do not go into a record", async () => {
  const [th, recordId] = [await chat(), await claim()];
  await miaWrites(th);
  await miaLeaves(th);
  const s: Step = { k: "x", tool: "records_update", input: () => ({ type: "claim", recordId, patch: { name: "zqsecret, leaves in March" } }) };
  await r.chain("owner", [s], undefined, undefined, th);
  await settle();
  assert.doesNotMatch(JSON.stringify((await r.as("member", "records.get", { type: "claim", recordId })).data), /zqsecret/);
});
