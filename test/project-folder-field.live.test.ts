// A project's record has a field that names its folder, and any record can have a field that names a file. Whoever may edit the record can write any id into them, so an id written there opens
// nothing: the server gives the project a folder of its own, and leaves the named folder and the named file exactly as they were.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { bootReach, PEOPLE, type Reach } from "./support/reach-kit.ts";

type Answer = { status: number; data: Record<string, unknown> };
type Call = (cap: string, input: Record<string, unknown>) => Promise<Answer>;
let r: Reach;
let noah: Call;
let n = 0;
before(async () => {
  r = await bootReach();
  noah = (cap, input) => r.as("member", cap, input);
});
after(async () => {
  await r?.stop();
});

const settle = async (): Promise<void> => {
  for (let i = 0; i < 8; i++) await r.d.hooks?.pump?.();
  await r.d.hooks?.runPeriodic?.("projects.folder_backfill");
  for (let i = 0; i < 8; i++) await r.d.hooks?.pump?.();
};
const personal = async (): Promise<{ folderId: string; fileId: string; name: string }> => {
  const roots = (await r.must("owner", "files.tree", {})).roots as Array<{ key: string; folderId: string }>;
  const name = `Private ${++n}`;
  const parentId = roots.find((x) => x.key === "personal")?.folderId;
  const { folderId } = (await r.must("owner", "files.folder.create", { parentId, name })).folder as { folderId: string };
  const { fileId } = (await r.must("owner", "files.create", { folderId, name: "secret.md", content: { text: "zqsecret" } }))
    .file as { fileId: string };
  return { folderId, fileId, name };
};
const recordOf = (a: Answer): string => {
  assert.equal(a.status, 200, JSON.stringify(a.data).slice(0, 300));
  return (a.data["record"] as { id: string }).id;
};
const untouched = async (x: { folderId: string; fileId: string; name: string }): Promise<void> => {
  const read = await noah("files.read", { fileId: x.fileId });
  assert.equal(JSON.stringify(read.data).includes("zqsecret"), false, "Noah does not read the file");
  assert.notEqual(read.status, 200);
  const { folder } = await r.must("owner", "files.folder.get", { folderId: x.folderId });
  assert.equal(folder.name, x.name, "the folder keeps its name");
  const { file } = await r.must("owner", "files.get", { fileId: x.fileId });
  assert.equal(file.folderId, x.folderId, "the file stays in its folder");
};

test("a new project record that names a colleague's folder does not open it, and gets a folder of its own", async () => {
  const x = await personal();
  assert.notEqual((await noah("files.read", { fileId: x.fileId })).status, 200, "closed before");
  const recordId = recordOf(await noah("records.create", { type: "project", fields: { title: "Mine", folder: x.folderId } }));
  await settle();
  await noah("records.update", { type: "project", recordId, patch: { title: "Renamed" } });
  await settle();
  await untouched(x);
  const { record } = await r.must("owner", "records.get", { type: "project", recordId });
  assert.notEqual(record.fields.folder, x.folderId, "the project has its own folder");
  assert.equal(typeof record.fields.folder, "string");
});

test("naming a colleague's folder in an own project, or in a record just made, does not open or rename it", async () => {
  const [x, y] = [await personal(), await personal()];
  const made = await noah("projects.create", { type: "project", title: "Own" });
  assert.equal(made.status, 200, JSON.stringify(made.data).slice(0, 300));
  await settle();
  const own = String(made.data["recordId"]);
  const bare = recordOf(await noah("records.create", { type: "project", fields: { title: "Bare" } }));
  for (const [recordId, folder] of [
    [own, x.folderId],
    [bare, y.folderId],
  ]) {
    await noah("records.update", { type: "project", recordId, patch: { folder } });
    await settle();
    await noah("records.update", { type: "project", recordId, patch: { title: `Changed ${++n}` } });
    await settle();
  }
  await untouched(x);
  await untouched(y);
});

test("naming a colleague's file in a file field does not move it to where Noah can read it", async () => {
  const x = await personal();
  const fields = [
    { key: "name", type: "text", title: "Name" },
    { key: "papers", type: "files", title: "Papers" },
  ];
  const def = { title: "Claim", plural: "Claims", icon: "table", titleField: "name", fields };
  await r.must("owner", "schema.apply", { ops: [{ op: "type.create", type: "claim", def }] });
  await settle();
  const recordId = recordOf(await noah("records.create", { type: "claim", fields: { name: "Mine", papers: [x.fileId] } }));
  await settle();
  await untouched(x);
  // the owner of the file may move it, but whatever they do to the record later, they never chose to share it
  const y = await personal();
  const owner = async (cap: string, input: Record<string, unknown>): Promise<void> => {
    await r.must("owner", cap, { type: "claim", ...input });
    await settle();
    await untouched(x);
  };
  await owner("records.update", { recordId, patch: { papers: [x.fileId, y.fileId] } });
  const added = (await r.must("owner", "files.get", { fileId: y.fileId })).file as { folderId: string };
  assert.notEqual(added.folderId, y.folderId, "the file the owner added is filed with the record");
  await noah("records.update", { type: "claim", recordId, patch: { papers: [] } });
  await settle();
  await owner("records.restore_version", { recordId, versionId: "ver_1" });
  await owner("records.create", { fields: { name: "Copy", papers: [x.fileId] } });
  // left where it is, never locked there: the owner can still open it to Noah by hand, by moving it or by sharing it
  await r.must("owner", "files.move", { fileId: x.fileId, toFolderId: added.folderId, name: "moved.md" });
  const z = await personal();
  await noah("records.create", { type: "claim", fields: { name: "Shared later", papers: [z.fileId] } });
  await settle();
  await untouched(z);
  await r.must("owner", "files.share", { fileId: z.fileId, subject: { kind: "person", id: PEOPLE.member }, level: "view" });
  for (const fileId of [x.fileId, z.fileId]) {
    const read = await noah("files.read", { fileId });
    assert.equal(read.status, 200, JSON.stringify(read.data).slice(0, 300));
    assert.equal(JSON.stringify(read.data).includes("zqsecret"), true, "Noah reads it once the owner says so");
  }
});
