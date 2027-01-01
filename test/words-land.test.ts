// Who reads the words an agent writes, in a company that has guests (host/src/gateway/words-land.ts, lib/closed-words.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { goalLand, withPages, wordsLand } from "../host/src/gateway/words-land.ts";
import { goalHeld, goalOpeners } from "../host/src/daemon/lands-on.ts";
import { membersIn, openersOf, readersAt } from "../lib/closed-words.ts";
import { handleOf, mayMean } from "../lib/person-handle.ts";
import type { ClosedCtx, WordsLand } from "../lib/closed-words.ts";

const KNOWN: Record<string, string> = { chn_1: "channel", fld_1: "folder", rec_1: "record", contact: "record_type" };
const typeOf = (id: string): string | undefined => KNOWN[id];
const SPACE = { type: "space", id: "spc_1" };
const ctx = (more: Partial<ClosedCtx> = {}): ClosedCtx => ({
  everyone: () => ["usr_ann", "usr_bob", "usr_gus"],
  members: () => ["usr_ann", "usr_bob"],
  mayAll: (people, _a, r) => people.every((p) => p !== "usr_gus" || r.id === "fld_1"),
  nothingMissing: () => true,
  readsChat: (people, r) => people.every((p) => p !== "usr_gus" || r.id === "chn_1"),
  inSeat: (seat, p) => seat.id === "grp_clients" && p === "usr_gus",
  ...more,
});
const guestReads = (land: WordsLand | null, c = ctx()): boolean => readersAt(c, land)?.includes("usr_gus") ?? true;

test("a guest is no reader of a place they can not open, and every member is", () => {
  assert.deepEqual(readersAt(ctx(), wordsLand({ recordId: "rec_1", text: "hello" }, { type: "record", id: "rec_1" }, typeOf)), ["usr_ann", "usr_bob"]);
  assert.deepEqual(readersAt(ctx(), wordsLand({ title: "hello there" }, SPACE, typeOf)), ["usr_ann", "usr_bob"]);
});
test("a guest reads what lands in a chat or folder they can open, however deep the call names it", () => {
  assert.equal(guestReads(wordsLand({ channelId: "chn_1", topic: "x y" }, { type: "channel", id: "chn_1" }, typeOf)), true);
  assert.equal(guestReads(wordsLand({ steps: [{ with: { folderId: "fld_1" } }] }, SPACE, typeOf)), true);
  assert.equal(guestReads(wordsLand({ name: "x" }, { type: "file", id: null, parent: "fld_1" }, typeOf)), true);
});
test("a guest who is named reads it, alone or through a group", () => {
  assert.equal(guestReads(wordsLand({ memberIds: ["usr_gus"] }, SPACE, typeOf)), true);
  assert.equal(guestReads(wordsLand({ to: { kind: "group", id: "grp_clients" } }, SPACE, typeOf)), true);
  assert.equal(guestReads(wordsLand({ memberIds: ["usr_bob"] }, SPACE, typeOf)), false);
});
test("where the words land not known: every guest counts", () => {
  assert.equal(wordsLand({ commentId: "cmt_9" }, SPACE, typeOf), null);
  assert.equal(guestReads(null), true);
  assert.equal(guestReads(wordsLand({ commentId: "cmt_9" }, { type: "record", id: "rec_1" }, typeOf)), false);
});
test("a mail address that gets it may be a guest's; one written in a record is only a field", () => {
  assert.equal(guestReads(wordsLand({ calendarId: "rec_1", attendees: [{ email: "gus@client.test" }] }, { type: "record", id: "rec_1" }, typeOf)), true);
  assert.equal(guestReads(wordsLand({ to: ["Gus <gus@client.test>"] }, SPACE, typeOf)), true);
  assert.equal(guestReads(wordsLand({ type: "contact", fields: { name: "Fox Ltd", email: "fox@client.test" } }, SPACE, typeOf)), false);
});
test("who is in the company not known now: nobody can say who reads it", () => {
  const stale = (): never => { throw new Error("being read again"); };
  assert.equal(readersAt(ctx({ everyone: stale }), { places: [], people: [] }), null);
  assert.equal(membersIn(ctx({ members: stale })), null);
  assert.equal(membersIn(ctx({ members: () => [] })), null);
});

test("a guest who can open a page on the folder reads what is written there", () => {
  const c = ctx({ mayAll: (people, _a, r) => people.every((p) => p !== "usr_gus" || r.id === "sit_1") });
  const land = wordsLand({ folderId: "fld_1", name: "x y" }, { type: "folder", id: "fld_1" }, typeOf);
  assert.equal(guestReads(land, c), false);
  assert.equal(guestReads(withPages(land, () => [{ id: "sit_1", access: "private" }]), c), true);
  assert.equal(guestReads(withPages(land, () => [{ id: "sit_2", access: "space" }]), c), false);
  assert.equal(withPages(land, () => [{ id: "sit_2", access: "public" }]), null);
  assert.equal(withPages(land, () => { throw new Error("no"); }), null);
  assert.equal(withPages(null, () => []), null);
});

test("words stay with a person only when nobody else can open any folder or file they land in", async () => {
  const shares = (more: { kind: string; id: string }[] = []) => [{ kind: "person", id: "usr_ann" }, { kind: "agent", id: "agt_1" }, ...more].map((subject) => ({ grant: { subject } }));
  const own = (more: Partial<ClosedCtx> = {}, extra: { kind: string; id: string }[] = []): ClosedCtx =>
    ctx({ mayAll: (people) => people.every((p) => p === "usr_ann"), call: async () => ({ shares: shares(extra) }), ...more });
  const mine = wordsLand({ folderId: "fld_1", name: "x" }, { type: "file", id: null, parent: "fld_1" }, typeOf);
  const stays = async (land: WordsLand | null, c = own()): Promise<boolean> => (await openersOf(c, land, "usr_ann", "agt_1"))?.join() === "usr_ann";
  assert.equal(await stays(mine), true);
  assert.equal(await stays(mine, own({ mayAll: (people) => people.every((p) => p !== "usr_gus") })), false, "a member can open it");
  for (const subject of [{ kind: "agent", id: "agt_2" }, { kind: "link", id: "lnk_1" }, { kind: "group", id: "grp_x" }])
    assert.equal(await stays(mine, own({}, [subject])), false, `also shared with a ${subject.kind}`);
  assert.equal(await stays(mine, own({ call: async () => Promise.reject(new Error("no")) })), false, "who it is shared with is not known");
  assert.equal(await stays(null), false);
  assert.equal(await stays(wordsLand({ recordId: "rec_1", folderId: "fld_1" }, { type: "record", id: "rec_1" }, typeOf)), false, "a record is not a folder");
  assert.equal(await stays(wordsLand({ folderId: "fld_1", memberIds: ["usr_bob"] }, { type: "folder", id: "fld_1" }, typeOf)), false, "somebody is named");
  assert.equal(await stays(wordsLand({ folderId: "fld_1", title: "x" }, SPACE, typeOf)), false, "about the company, a folder only beside it");
  assert.equal(await stays(wordsLand({ folderId: "fld_1", otherId: "zzz_9" }, { type: "folder", id: "fld_1" }, typeOf)), false, "one place nobody knows");
});

test("a guest named by handle or name reads it; the same word in a text is only a word", () => {
  const meant = (w: string): string[] => mayMean(w, "Gus Fox", "usr_gus") ? ["usr_gus"] : [];
  for (const to of [handleOf("Gus Fox", "usr_gus"), "Gus Fox", "gus"]) assert.equal(guestReads(wordsLand({ to }, SPACE, typeOf, meant)), true, to);
  assert.equal(guestReads(wordsLand({ to: "bob" }, SPACE, typeOf, meant)), false);
  assert.equal(guestReads(wordsLand({ title: "gus" }, SPACE, typeOf, meant)), false);
});
test("the id of a step is only its name, and a place inside the step still counts", () => {
  const step = (more: object): object => ({ definition: { nodes: [{ id: "n1", key: "chat.send", ...more }] } });
  assert.equal(guestReads(wordsLand(step({ params: { text: "hello there" } }), SPACE, typeOf)), false);
  assert.equal(guestReads(wordsLand(step({ params: { channelId: "chn_1" } }), SPACE, typeOf)), true);
  assert.equal(guestReads(wordsLand(step({ commentId: "cmt_9" }), SPACE, typeOf)), true);
});
test("a place or receiver worked out later may be a guest's", () => {
  assert.equal(guestReads(wordsLand({ channelId: "{{trigger.channel}}" }, SPACE, typeOf)), true);
  assert.equal(guestReads(wordsLand({ to: "{{trigger.who}}" }, SPACE, typeOf)), true);
  assert.equal(guestReads(wordsLand({ text: "Hi {{trigger.who}}" }, SPACE, typeOf)), false);
});

test("the words of a goal: a guest counts only when they help, own it, are named, or can open what it hangs on", () => {
  const land = (held: readonly string[] | undefined, input: object = {}): WordsLand | null => goalLand({ goalId: "gol_1", title: "x y", ...input }, "gol_1", held, typeOf);
  assert.deepEqual(readersAt(ctx(), land(["usr_ann"])), ["usr_ann", "usr_bob"], "a draft with nothing but its owner");
  assert.equal(guestReads(land(["usr_ann", "agt_1", "rec_1"])), true, "an agent whose type is not known counts as not known");
  assert.equal(guestReads(land(["usr_ann", "rec_1"])), false);
  assert.equal(guestReads(land(["usr_ann", "usr_gus"])), true, "the guest helps");
  assert.equal(guestReads(land(["usr_ann", "fld_1"])), true, "the guest can open the project or folder");
  assert.equal(guestReads(land(["usr_ann"], { helpers: [{ kind: "person", id: "usr_gus" }] })), true, "the call itself lets the guest in");
  assert.equal(guestReads(land(["usr_ann", "prj_gone"])), true, "what it hangs on is not known");
  assert.equal(land(undefined), null, "no such goal");
});

test("what a goal hangs on is read with every person who helps, also before they are in its chat", () => {
  const row = { owner: "usr_ann", helpers: JSON.stringify([{ kind: "person", id: "usr_gus" }, { kind: "agent", id: "agt_1" }]), project_id: "prj_1", thread_id: null, folder_id: "fld_1", root_task_id: null };
  const held = (rows: object[]): readonly string[] | undefined => goalHeld({ all: () => rows } as unknown as Parameters<typeof goalHeld>[0], "gol_1");
  assert.deepEqual(held([row]), ["usr_ann", "usr_gus", "prj_1", "fld_1"]);
  assert.equal(held([]), undefined, "no such goal");
  assert.equal(held([{ ...row, helpers: "broken" }]), undefined, "what can not be read is not known");
});

test("who may open a goal: its people, who sees its project, an admin once the owner has left; who opens only its chat, task or folder is told apart", () => {
  const row = { owner: "usr_ann", helpers: JSON.stringify([{ kind: "person", id: "usr_bob" }, { kind: "agent", id: "agt_1" }]), project_id: "prj_1", thread_id: "thr_1", folder_id: "fld_1", root_task_id: "tsk_1" };
  const may: Record<string, string[]> = { prj_1: ["usr_pia"], thr_1: ["usr_ann", "usr_tom"], tsk_1: ["usr_tom"], fld_1: ["usr_fay"] };
  const who = {
    everyone: () => ["usr_ann", "usr_bob", "usr_pia", "usr_tom", "usr_fay", "usr_adm", "usr_out"],
    opens: (p: string, r: { type: string; id: string }) => ({ prj: "project", thr: "thread", tsk: "task", fld: "folder" })[r.id.slice(0, 3)] === r.type && may[r.id]!.includes(p),
    admin: (p: string) => p === "usr_adm",
  };
  const openers = (rows: object[], w = who): readonly string[] | null => goalOpeners({ all: () => rows } as unknown as Parameters<typeof goalOpeners>[0], "gol_1", w);
  assert.deepEqual([...openers([row])!].sort(), ["fld_1:usr_fay", "thr_1:usr_tom", "tsk_1:usr_tom", "usr_ann", "usr_bob", "usr_pia"]);
  const alone = { ...row, project_id: null, thread_id: null, folder_id: null, root_task_id: null };
  assert.deepEqual(openers([alone]), ["usr_ann", "usr_bob"], "an admin does not open a goal with no project");
  const left = { ...who, everyone: () => who.everyone().filter((p) => p !== "usr_ann") };
  assert.deepEqual(openers([alone], left), ["usr_bob", "usr_adm"], "until its owner has left");
  assert.equal(openers([]), null, "no such goal");
  assert.equal(openers([{ ...row, helpers: "broken" }]), null, "what can not be read is not known");
  const reading = { ...who, everyone: (): string[] => { throw new Error("access is being read again"); } };
  assert.equal(openers([row], reading), null, "access is being read again");
});
