// An agent moves or copies a file to a place that people get into through a record. The folder itself is shared with nobody, so the question has to come from who can really open it: they stay out until a person says yes,
// and the question names the file and who could open it.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { bootReach, PEOPLE, type Reach, type ToolOut } from "./support/reach-kit.ts";

type Card = { id: string; title: string };
let r: Reach;
let n = 0;
before(async () => {
  r = await bootReach();
  const fields = [
    { key: "name", type: "text", title: "Name" },
    { key: "papers", type: "files", title: "Papers" },
  ];
  const def = { title: "Claim", plural: "Claims", icon: "table", titleField: "name", fields };
  await r.must("owner", "schema.apply", { ops: [{ op: "type.create", type: "claim", def }] });
  await settle();
});
after(async () => {
  await r?.stop();
});

const settle = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await r.d.hooks?.pump?.();
};
const own = async (): Promise<{ folderId: string; fileId: string; name: string }> => {
  const roots = (await r.must("owner", "files.tree", {})).roots as Array<{ key: string; folderId: string }>;
  const parentId = roots.find((x) => x.key === "personal")?.folderId;
  const { folderId } = (await r.must("owner", "files.folder.create", { parentId, name: `Private ${++n}` })).folder as { folderId: string };
  const name = `secret${++n}.md`;
  const { fileId } = (await r.must("owner", "files.create", { folderId, name, content: { text: "zqsecret" } })).file as { fileId: string };
  return { folderId, fileId, name };
};
/** A record with a folder of its own, and one paper in it. With `guest` the guest may edit the record; nothing is said about the folder. */
const claim = async (guest: boolean): Promise<{ recordId: string; folderId: string; paper: string }> => {
  const recordId = (await r.must("owner", "records.create", { type: "claim", fields: { name: `Claim ${++n}` } })).record.id as string;
  if (guest)
    await r.must("owner", "access.share", { resource: { type: "record", id: recordId }, subject: { kind: "person", id: PEOPLE.guest }, level: "edit" });
  // the first paper named in the record makes its folder: nobody is named on that folder, everybody gets in through the record
  const paper = (await own()).fileId;
  await r.must("owner", "records.update", { type: "claim", recordId, patch: { papers: [paper] } });
  await settle();
  const folderId = await folderOf(paper);
  assert.equal((await r.as("guest", "files.read", { fileId: paper })).status === 200, guest, "the guest opens what is in the folder only through the record");
  return { recordId, folderId, paper };
};
const guestReads = async (fileId: string): Promise<boolean> => {
  const read = await r.as("guest", "files.read", { fileId });
  return read.status === 200 && JSON.stringify(read.data).includes("zqsecret");
};
const cards = async (): Promise<Card[]> => (await r.must("owner", "tasks.list", { scope: "all", limit: 100 })).tasks as Card[];
/** What the agent did, and the questions it left. */
const asks = async (go: () => Promise<ToolOut>): Promise<{ out: ToolOut; made: Card[] }> => {
  const had = new Set((await cards()).map((c) => c.id));
  const out = await go();
  await settle();
  return { out, made: (await cards()).filter((c) => !had.has(c.id)) };
};
const says = (card: Card | undefined, file: string): void => {
  assert.ok(card, "a person is asked");
  assert.ok(card.title.includes(file), `the question names the file: ${card.title}`);
  assert.match(card.title, /Tess/, "the question names who could open it");
};
const press = async (card: Card | undefined, action: "approve" | "reject"): Promise<void> => {
  await r.must("owner", "tasks.act", { taskId: card!.id, action, ...(action === "reject" ? { note: "Leave it there" } : {}) });
  await settle();
};
const folderOf = async (fileId: string): Promise<string> => (await r.must("owner", "files.get", { fileId })).file.folderId as string;

test("a move to a record's folder waits, and a no leaves the file where it was", async () => {
  const [x, to] = [await own(), await claim(true)];
  const { made } = await asks(() => r.act("owner", "files_move", { fileId: x.fileId, toFolderId: to.folderId }));
  assert.equal(await guestReads(x.fileId), false, "the guest stays out while it waits");
  says(made[0], x.name);
  await press(made[0], "reject");
  assert.equal(await folderOf(x.fileId), x.folderId);
  assert.equal(await guestReads(x.fileId), false);
});

test("a yes to the move does it", async () => {
  const [x, to] = [await own(), await claim(true)];
  const { made } = await asks(() => r.act("owner", "files_move", { fileId: x.fileId, toFolderId: to.folderId }));
  assert.equal(await guestReads(x.fileId), false);
  says(made[0], x.name);
  await press(made[0], "approve");
  assert.equal(await folderOf(x.fileId), to.folderId);
  assert.equal(await guestReads(x.fileId), true);
});

test("it waits too in a chat that read a stranger's words", async () => {
  const [x, to] = [await own(), await claim(true)];
  const { made } = await asks(
    async () =>
      (await r.chain("owner", [
        { k: "read", tool: "inbox_needs_match", input: () => ({}) },
        { k: "move", tool: "files_move", input: () => ({ fileId: x.fileId, toFolderId: to.folderId }) },
      ]))["move"]!,
  );
  assert.equal(await guestReads(x.fileId), false);
  says(made[0], x.name);
});

test("a copy and a folder are asked about in the same way", async () => {
  const to = await claim(true);
  const x = await own();
  const copy = await asks(() => r.act("owner", "files_copy", { fileId: x.fileId, toFolderId: to.folderId }));
  const inside = (await r.must("owner", "files.list", { section: "space", folder: to.folderId, limit: 100 })).files as Array<{ name: string }>;
  assert.equal(inside.some((f) => f.name === x.name), false, "no copy yet");
  says(copy.made[0], x.name);
  const y = await own();
  const folder = await asks(() => r.act("owner", "files_folder_move", { folderId: y.folderId, toParentId: to.folderId }));
  assert.equal(await guestReads(y.fileId), false);
  assert.ok(folder.made[0], "a person is asked");
  assert.match(folder.made[0].title, /Private \d+.*Tess/);
});

test("nobody is asked when nobody new can open it", async () => {
  const [x, home, first, other] = [await own(), await own(), await claim(true), await claim(true)];
  for (const [fileId, toFolderId] of [
    [x.fileId, home.folderId],
    [first.paper, other.folderId],
  ]) {
    const { out, made } = await asks(() => r.act("owner", "files_move", { fileId, toFolderId }));
    assert.equal(out.ok, true, out.text.slice(0, 300));
    assert.deepEqual(made, []);
    assert.equal(await folderOf(fileId!), toFolderId);
  }
});

test("a record only teammates can open is asked about too, and the guest is not named", async () => {
  const [x, to] = [await own(), await claim(false)];
  const { made } = await asks(() => r.act("owner", "files_move", { fileId: x.fileId, toFolderId: to.folderId }));
  assert.notEqual((await r.as("member", "files.read", { fileId: x.fileId })).status, 200, "the teammate stays out");
  assert.ok(made[0]?.title.includes(x.name), made[0]?.title);
  assert.match(made[0]!.title, /everyone in the Space can open it/);
  assert.doesNotMatch(made[0]!.title, /Tess/, "the guest can not open it there, so the question does not say so");
});

test("a person moves their own file without a question", async () => {
  const [x, to] = [await own(), await claim(true)];
  await r.must("owner", "files.move", { fileId: x.fileId, toFolderId: to.folderId });
  assert.equal(await guestReads(x.fileId), true);
});
