// What a person allowed is what happens: while the question about a move waits, a file can slip into the folder and people can be let into the place it goes to. Allow then moves nothing, and the question comes back
// with what is so now. And a move that lets somebody change what they could only read is asked about like one that lets them open it.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { bootReach, PEOPLE, type Reach, type ToolOut } from "./support/reach-kit.ts";

type Card = { id: string; title: string };
let r: Reach;
let n = 0;
before(async () => {
  r = await bootReach();
  const def = { title: "Claim", plural: "Claims", icon: "table", titleField: "name", fields: [{ key: "name", type: "text", title: "Name" }, { key: "papers", type: "files", title: "Papers" }] };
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
const share = (type: string, id: string, person: string, level: string): Promise<unknown> =>
  r.must("owner", "access.share", { resource: { type, id }, subject: { kind: "person", id: person }, level });
/** A record with a folder of its own. With `guest` the guest may edit the record, and so what is in the folder. */
const claim = async (guest: boolean): Promise<{ recordId: string; folderId: string }> => {
  const recordId = (await r.must("owner", "records.create", { type: "claim", fields: { name: `Claim ${++n}` } })).record.id as string;
  if (guest) await share("record", recordId, PEOPLE.guest, "edit");
  const paper = (await own()).fileId;
  await r.must("owner", "records.update", { type: "claim", recordId, patch: { papers: [paper] } });
  await settle();
  return { recordId, folderId: await folderOf(paper) };
};
const reads = async (who: "guest" | "member", fileId: string): Promise<boolean> => (await r.as(who, "files.read", { fileId })).status === 200;
const memberRenames = async (fileId: string): Promise<boolean> => (await r.as("member", "files.rename", { fileId, name: `renamed${++n}.md` })).status === 200;
const folderOf = async (fileId: string): Promise<string> => (await r.must("owner", "files.get", { fileId })).file.folderId as string;
const parentOf = async (folderId: string): Promise<string> => (await r.must("owner", "files.folder.get", { folderId })).folder.parentId as string;
const cards = async (): Promise<Card[]> => (await r.must("owner", "tasks.list", { scope: "all", limit: 100 })).tasks as Card[];
/** What the agent did, and the questions it left. */
const asks = async (tool: string, input: Record<string, unknown>): Promise<{ out: ToolOut; card: Card | undefined }> => {
  const had = new Set((await cards()).map((c) => c.id));
  const out = await r.act("owner", tool, input);
  await settle();
  const made = (await cards()).filter((c) => !had.has(c.id));
  assert.ok(made.length < 2, "one question at most");
  return { out, card: made[0] };
};
/** The person opens the card, reads it and presses Allow. */
const allow = async (card: Card | undefined): Promise<{ status: number; text: string }> => {
  assert.ok(card, "a person is asked");
  const { digest } = (await r.must("owner", "tasks.get", { taskId: card.id })).task as { digest?: string };
  const a = await r.as("owner", "tasks.act", { taskId: card.id, action: "approve", ...(digest ? { digest } : {}) });
  await settle();
  return { status: a.status, text: JSON.stringify(a.data) };
};
const note = async (card: Card | undefined): Promise<string> => String((await r.must("owner", "tasks.get", { taskId: card!.id })).task.blocks[0].data.note ?? "");
/** The first Allow moves nothing and the question says what is new; the next one, on what it says now, does it. */
const againThenGoes = async (card: Card | undefined, says: RegExp): Promise<void> => {
  const first = await allow(card);
  assert.notEqual(first.status, 200, "nothing is moved on what the person did not read");
  assert.match(first.text, /changed while it waited/);
  assert.match(await note(card), says);
};

test("a file that slips into the folder while the question waits is not opened with it", async () => {
  const [x, y, dest] = [await own(), await own(), await claim(true)];
  const { card } = await asks("files_folder_move", { folderId: x.folderId, toParentId: dest.folderId });
  assert.match(await note(card), new RegExp(x.name), "the question names what is in the folder");
  await r.must("owner", "files.move", { fileId: y.fileId, toFolderId: x.folderId });
  await againThenGoes(card, new RegExp(y.name));
  assert.equal(await reads("guest", y.fileId), false, "the guest does not get the file nobody was asked about");
  assert.notEqual(await parentOf(x.folderId), dest.folderId);
  assert.equal((await allow(card)).status, 200);
  assert.equal(await parentOf(x.folderId), dest.folderId);
});

test("new words in a file of the folder are read again too", async () => {
  const [x, dest] = [await own(), await claim(true)];
  const { card } = await asks("files_folder_move", { folderId: x.folderId, toParentId: dest.folderId });
  await r.must("owner", "files.write", { fileId: x.fileId, content: { text: "zqsecret and more" } });
  await againThenGoes(card, new RegExp(x.name));
  assert.equal(await reads("guest", x.fileId), false);
});

for (const tool of ["files_move", "files_copy"])
  test(`${tool}: a file written again while the question waits is read again`, async () => {
    const [x, dest] = [await own(), await claim(true)];
    const { card } = await asks(tool, { fileId: x.fileId, toFolderId: dest.folderId });
    await r.must("owner", "files.write", { fileId: x.fileId, content: { text: "zqsecret and more" } });
    await againThenGoes(card, new RegExp(x.name));
    assert.equal(await folderOf(x.fileId), x.folderId);
    assert.equal((await allow(card)).status, 200);
  });

for (const [tool, what] of [["files_move", "a move"], ["files_copy", "a copy"]] as const)
  test(`${what}: somebody let into the place while the question waits does not get the file on that yes`, async () => {
    const [x, dest] = [await own(), await claim(false)];
    const { card } = await asks(tool, { fileId: x.fileId, toFolderId: dest.folderId });
    assert.doesNotMatch(`${card?.title} ${await note(card)}`, /Tess/);
    await share("record", dest.recordId, PEOPLE.guest, "edit");
    await againThenGoes(card, /Tess/);
    const there = async (): Promise<boolean> =>
      ((await r.must("owner", "files.list", { section: "space", folder: dest.folderId, limit: 100 })).files as Array<{ name: string }>).some((f) => f.name === x.name);
    assert.equal(await there(), false);
    assert.equal((await allow(card)).status, 200);
    assert.equal(await there(), true);
  });

test("somebody the question named who may change it by now is read again", async () => {
  const [x, dest] = [await own(), await own()];
  await share("folder", dest.folderId, PEOPLE.member, "view");
  const { card } = await asks("files_move", { fileId: x.fileId, toFolderId: dest.folderId });
  assert.match(await note(card), /Can open it there: .*Noah/);
  await share("folder", dest.folderId, PEOPLE.member, "edit");
  await againThenGoes(card, /Can open and change it there: .*Noah/);
});

test("with nothing changed one Allow is enough", async () => {
  const [x, dest] = [await own(), await claim(true)];
  const { card } = await asks("files_folder_move", { folderId: x.folderId, toParentId: dest.folderId });
  assert.equal((await allow(card)).status, 200);
  assert.equal(await reads("guest", x.fileId), true);
});

/** A private file everybody may read, and nobody else may change. */
const readable = async (): Promise<Awaited<ReturnType<typeof own>>> => {
  const x = await own();
  await r.must("owner", "access.share", { resource: { type: "file", id: x.fileId }, subject: { kind: "group", id: "grp_everyone" }, level: "view" });
  assert.deepEqual([await reads("member", x.fileId), await memberRenames(x.fileId)], [true, false]);
  return x;
};

test("a move that lets people change what they could only read is asked about, and says so", async () => {
  const [x, dest] = [await readable(), await claim(false)];
  const { card } = await asks("files_move", { fileId: x.fileId, toFolderId: dest.folderId });
  assert.equal(await folderOf(x.fileId), x.folderId, "it stays while the question waits");
  assert.equal(await memberRenames(x.fileId), false);
  assert.ok(card, "a person is asked");
  assert.match(card.title, /everyone in the Space can change it/);
  assert.match(await note(card), /Can only open it now, and change it there: everyone in the Space/);
  assert.equal((await allow(card)).status, 200);
  assert.equal(await memberRenames(x.fileId), true);
});

test("a copy among people who can read it already asks nothing: the one they read stays as it is", async () => {
  const [x, dest] = [await readable(), await claim(false)];
  const { out, card } = await asks("files_copy", { fileId: x.fileId, toFolderId: dest.folderId });
  assert.equal(card, undefined);
  assert.equal(out.ok, true, out.text.slice(0, 300));
  assert.equal(await memberRenames(x.fileId), false);
});

test("a file brought back from the Trash into a shared place is asked about in the same way", async () => {
  const [x, dest] = [await own(), await claim(false)];
  await r.must("owner", "files.delete", { fileId: x.fileId });
  const { out, card } = await asks("files_restore", { fileId: x.fileId, toFolderId: dest.folderId });
  assert.ok(card, `a person is asked: ${out.text.slice(0, 300)}`);
  await share("record", dest.recordId, PEOPLE.guest, "edit");
  await againThenGoes(card, /Tess/);
  assert.equal(await reads("guest", x.fileId), false);
  assert.equal((await allow(card)).status, 200);
  assert.equal(await folderOf(x.fileId), dest.folderId);
});

test("a folder moved to the top of its tree, with no place named, is asked about when the top is open to more people", async () => {
  const roots = (await r.must("owner", "files.tree", {})).roots as Array<{ key: string; folderId: string }>;
  const top = roots.find((x) => x.key === "projects")!.folderId;
  const made = async (parentId: string): Promise<string> => (await r.must("owner", "files.folder.create", { parentId, name: `Closed ${++n}` })).folder.folderId as string;
  const closed = await made(top);
  await r.must("owner", "access.audience_set", { resource: { type: "folder", id: closed }, audience: "added" });
  await r.must("owner", "access.share", { resource: { type: "folder", id: closed }, subject: { kind: "agent", id: r.assistant("owner") }, level: "edit" });
  const inner = await made(closed);
  const { fileId } = (await r.must("owner", "files.create", { folderId: inner, name: "closed.md", content: { text: "zqsecret" } })).file as { fileId: string };
  assert.equal(await reads("member", fileId), false);
  const { card } = await asks("files_folder_move", { folderId: inner });
  assert.equal(await reads("member", fileId), false, "it stays closed while the question waits");
  assert.ok(card, "a person is asked");
  assert.match(card.title, /to where .*Noah Berg.* can open it/);
  assert.match(await note(card), /Can open (and change )?it there: .*Noah Berg[^]*closed\.md/);
  assert.equal((await allow(card)).status, 200);
  assert.equal(await parentOf(inner), top);
});

test("an agent that comes in through a group while the question waits is read again too", async () => {
  const [x, dest] = [await own(), await own()];
  const { group } = await r.must("owner", "access.groups.create", { name: `Crew ${++n}`, members: [{ kind: "person", id: PEOPLE.member }] });
  await r.must("owner", "access.share", { resource: { type: "folder", id: dest.folderId }, subject: { kind: "group", id: group.id }, level: "edit" });
  const { card } = await asks("files_move", { fileId: x.fileId, toFolderId: dest.folderId });
  assert.doesNotMatch(await note(card), /Scout/);
  await r.must("owner", "access.groups.add_member", { groupId: group.id, member: { kind: "agent", id: "agt_scout" } });
  await againThenGoes(card, /Also shared there with: Scout/);
  assert.equal(await folderOf(x.fileId), x.folderId);
  assert.equal((await allow(card)).status, 200);
});
