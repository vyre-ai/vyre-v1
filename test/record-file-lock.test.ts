// The rule of the lock by itself, with nothing else in front of it: which files an agent names in a record may open there. The running product is in record-file-lock.live.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRecordFileLock, type RecordFileLock } from "../host/src/daemon/record-file-lock.ts";
import type { CommitBatch } from "../host/src/invoke.ts";
import type { ReadResource } from "../host/src/seams/answer-reads.ts";

const SECRET = { type: "file", id: "fil_secret" } as ReadResource;
const by = (input: unknown, place = "chat1") => ({ agent: "agt_a", asker: "usr_o", place, direct: true, input });
const batch = (cap: string, type: string, payload: unknown, who: CommitBatch["by"], id = "evt_1"): CommitBatch =>
  ({ cap, v: 1, principal: "agt_a", events: [{ id, type, payload }], audit: null, by: who }) as unknown as CommitBatch;

const TEXT = { content: { text: "words" } };
/** This person can open the record and none of the private things. */
function setup(pagesWiden = false, reader = "usr_noah") {
  const read: ReadResource[] = [];
  const lock = createRecordFileLock({
    newReaders: () => [reader],
    guest: (p) => p === "usr_guest",
    opens: () => true,
    pagesWiden: () => pagesWiden,
    reads: () => [...read],
    wordsOpen: async ({ reads }) => !reads.some((x) => x.id === SECRET.id),
    saved: async () => undefined,
    names: async () => "Tess",
    warn: () => undefined,
  });
  return { lock, read };
}
const make = (lock: RecordFileLock): void => lock.note(batch("files.create", "file.created", { fileId: "fil_own" }, by(TEXT)));
const rewrite = (lock: RecordFileLock): void => lock.note(batch("files.write", "file.version_added", { fileId: "fil_own" }, by(TEXT)));
const nameIt = (lock: RecordFileLock, place?: string): void => lock.note(batch("records.update", "record.updated", { recordId: "rec_1", fields: { papers: ["fil_own"] }, prev: {} }, by({}, place), "evt_name"));

test("its own file, made from nothing private, opens and nothing is said", async () => {
  const { lock } = setup();
  make(lock);
  nameIt(lock);
  assert.equal(await lock.mayOpen("evt_name", "fil_own"), true);
  assert.equal(await lock.notice(["evt_name"]), undefined);
});

test("its own file stays closed when a guest could open it with the record, and the agent is told", async () => {
  const { lock } = setup(false, "usr_guest");
  make(lock);
  nameIt(lock);
  assert.equal(await lock.mayOpen("evt_name", "fil_own"), false);
  assert.match((await lock.notice(["evt_name"])) ?? "", /stays private, because Tess could open it there/);
});

test("made after it read something private, it stays closed and the agent is told", async () => {
  const { lock, read } = setup();
  read.push(SECRET);
  make(lock);
  nameIt(lock);
  assert.equal(await lock.mayOpen("evt_name", "fil_own"), false);
  assert.match((await lock.notice(["evt_name"])) ?? "", /stays private, because Tess could open it there/);
});

test("written again after it read something private, it stays closed", async () => {
  const { lock, read } = setup();
  make(lock);
  read.push(SECRET);
  rewrite(lock);
  nameIt(lock);
  assert.equal(await lock.mayOpen("evt_name", "fil_own"), false);
});

test("named from another chat, it stays closed", async () => {
  const { lock } = setup();
  make(lock);
  nameIt(lock, "chat2");
  assert.equal(await lock.mayOpen("evt_name", "fil_own"), false);
});

test("a person's words added after it was named close it again", async () => {
  const { lock } = setup();
  make(lock);
  nameIt(lock);
  assert.equal(await lock.mayOpen("evt_name", "fil_own"), true);
  lock.note(batch("files.write", "file.version_added", { fileId: "fil_own" }, undefined, "evt_2"));
  assert.equal(await lock.mayOpen("evt_name", "fil_own"), false);
});

const own = { fileId: "fil_own" };
const opensNow = async (lock: RecordFileLock): Promise<boolean> => {
  nameIt(lock);
  return lock.mayOpen("evt_name", "fil_own");
};
/** Changes that can carry words into the file, or that nobody has thought of yet. */
const CHANGES: [string, string, string | null, unknown][] = [
  ["a new name", "files.rename", "file.renamed", { ...own, name: "words.md" }],
  ["a comment", "files.comments.add", "file.comment_added", { ...own, text: "words" }],
  ["a highlight", "files.marks.add", "file.highlighted", { target: { type: "file", id: "fil_own" } }],
  ["a drawing", "files.markup.save", "file.markup_saved", own],
  ["a version's name, which tells nobody", "files.name_version", null, { ...own, name: "words" }],
  ["a kind of change that is new", "later.thing", "later.thing_done", {}],
];
for (const [what, cap, type, input] of CHANGES)
  test(`${what} from another chat closes its own file`, async () => {
    const { lock } = setup();
    make(lock);
    const b = batch(cap, type ?? "", own, by(input, "chat2"), "evt_2");
    lock.note(type === null ? { ...b, events: [] } : b);
    assert.equal(await opensNow(lock), false);
  });

test("a comment by a person closes it too", async () => {
  const { lock } = setup();
  make(lock);
  lock.note(batch("files.comments.add", "file.comment_added", own, undefined, "evt_2"));
  assert.equal(await opensNow(lock), false);
});

test("a move, a star and a new picture of its page leave it open", async () => {
  const { lock } = setup();
  make(lock);
  lock.note(batch("files.move", "file.moved", own, by(own, "chat2"), "evt_2"));
  lock.note(batch("files.star", "file.starred", own, undefined, "evt_3"));
  lock.note(batch("previews.render", "preview.ready", own, undefined, "evt_4"));
  assert.equal(await opensNow(lock), true);
});

test("a file made in one chat does not become another chat's own by a new name there", async () => {
  const { lock } = setup();
  make(lock);
  lock.note(batch("files.rename", "file.renamed", own, by({ ...own, name: "plan.md" }, "chat2"), "evt_2"));
  nameIt(lock, "chat2");
  assert.equal(await lock.mayOpen("evt_name", "fil_own"), false);
});

test("a new name in the same chat is looked at again: open while it read nothing private, closed after", async () => {
  const { lock, read } = setup();
  const rename = (): void => lock.note(batch("files.rename", "file.renamed", own, by({ ...own, name: "plan.md" }), "evt_2"));
  make(lock);
  rename();
  assert.equal(await opensNow(lock), true);
  read.push(SECRET);
  rename();
  assert.equal(await opensNow(lock), false);
});

test("what it had read before still counts when it writes again", async () => {
  const { lock, read } = setup();
  read.push(SECRET);
  make(lock);
  read.length = 0;
  rewrite(lock);
  assert.equal(await opensNow(lock), false);
});

test("stored words of something else are not its own", async () => {
  const { lock } = setup();
  lock.note(batch("files.create", "file.created", own, by({ content: { blobId: "blb_1" } })));
  assert.equal(await opensNow(lock), false);
});

test("a page that would show it to somebody new keeps it out of the folder", async () => {
  for (const widens of [false, true]) {
    const { lock } = setup(widens);
    make(lock);
    nameIt(lock);
    assert.equal(await lock.mayOpen("evt_name", "fil_own", "fld_rec"), !widens);
  }
});
