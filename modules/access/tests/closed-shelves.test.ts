// What belongs to a closed project or deal does not stay open on a shared shelf: closing it takes its files off, and taking a file off never puts it back where it no longer lies.
import test from "node:test";
import assert from "node:assert/strict";
import { putPrincipal } from "../handlers/roles.ts";
import { audienceSet, foldersCreate, foldersPlace, foldersUnplace, levelFor, share } from "../handlers/share.ts";
import type { ShareCtx } from "../handlers/share.ts";
import { strays, tieBack } from "../handlers/strays.ts";
import { MemoryDb } from "../fixtures/db.ts";
import { storeOf } from "../projections.ts";

const NOW = 1_700_000_000_000;

async function rig() {
  const events: { name: string; payload: unknown }[] = [];
  const base: ShareCtx = {
    space: "spc_test",
    principal: { kind: "person", id: "usr_ada" },
    trace: { traceId: "0123456789abcdef0123456789abcdef" },
    now: () => NOW,
    db: new MemoryDb(),
    emit: (name, _subject, payload) => void events.push({ name, payload }),
  };
  const store = storeOf(base as unknown as Parameters<typeof storeOf>[0]);
  for (const id of ["usr_ada", "usr_bea", "usr_cy"]) {
    putPrincipal(store, { id, kind: "person", name: id });
    store.setRoles(id, [id === "usr_ada" ? "rol_owner" : "rol_member"]);
  }
  putPrincipal(store, { id: "svc_host", kind: "service", name: "Vyre" } as never);
  const put = (id: string, type: string, parentId: string | null): void =>
    void store.resources.set(id, { id, type, parentId, label: "public", ownerId: "usr_bea", holds: 0 });
  put("spc_test", "space", null);
  put("rty_project", "record_type", "spc_test");
  for (const n of ["a", "b"]) {
    put(`rec_${n}`, "record", "rty_project");
    put(`fld_${n}`, "folder", `rec_${n}`);
    put(`fld_${n}deep`, "folder", `fld_${n}`);
    put(`fil_${n}`, "file", `fld_${n}`);
    put(`fil_${n}deep`, "file", `fld_${n}deep`);
  }
  const role = (id: string, level: "view" | "manage"): void =>
    void store.grants.set(`gnt_${id}`, { id: `gnt_${id}`, subject: { kind: "role", id }, resource: { type: "space", id: "spc_test" }, level, conditions: {}, by: "usr_ada", createdAt: NOW });
  role("rol_member", "view");
  role("rol_owner", "manage");
  store.bump();
  const as = (id: string): ShareCtx => ({ ...base, principal: { kind: "person", id } });
  const host: ShareCtx = { ...base, principal: { kind: "service", id: "svc_host" } };
  const shelf = (await foldersCreate(as("usr_ada"), { type: "file", name: "Shelf", scope: "space" })).folder.id;
  await share(as("usr_ada"), { resource: { type: "folder", id: shelf }, subject: { kind: "person", id: "usr_bea" }, level: "edit" });
  await share(as("usr_ada"), { resource: { type: "folder", id: shelf }, subject: { kind: "person", id: "usr_cy" }, level: "view" });
  const cyReads = (id: string): boolean => levelFor(store, "usr_cy", store.resources.get(id)!, NOW) !== null;
  const place = async (id: string): Promise<void> => {
    await foldersPlace(as("usr_bea"), { resource: { type: "file", id }, folderId: shelf });
    assert.equal(cyReads(id), true, `${id} is open on the shelf`);
  };
  const home = (id: string): string | null => store.resources.get(id)!.parentId;
  return { store, events, as, host, shelf, place, cyReads, home };
}

test("closing a project takes its files off shared shelves, also from a deeper folder, and leaves the others", async () => {
  const r = await rig();
  for (const id of ["fil_a", "fil_adeep", "fil_b"]) await r.place(id);
  await audienceSet(r.as("usr_bea"), { resource: { type: "record", id: "rec_a" }, audience: "added" });
  assert.deepEqual([r.cyReads("fil_a"), r.cyReads("fil_adeep"), r.cyReads("fil_b")], [false, false, true]);
  assert.deepEqual([r.home("fil_a"), r.home("fil_adeep"), r.home("fil_b")], ["fld_a", "fld_adeep", r.shelf]);
  const off = r.events.filter((e) => e.name === "item.moved" && !("toFolderId" in (e.payload as object)));
  assert.deepEqual(off.map((e) => (e.payload as { resource: { id: string } }).resource.id).sort(), ["fil_a", "fil_adeep"]);
});

test("closing the project folder itself, and closing every project of a kind, does the same", async () => {
  const one = await rig();
  await one.place("fil_adeep");
  await audienceSet(one.as("usr_bea"), { resource: { type: "folder", id: "fld_a" }, audience: "added" });
  assert.equal(one.cyReads("fil_adeep"), false);
  const all = await rig();
  await all.place("fil_a");
  await all.place("fil_b");
  await audienceSet(all.as("usr_ada"), { resource: { type: "record_type", id: "rty_project" }, audience: "added" });
  assert.deepEqual([all.cyReads("fil_a"), all.cyReads("fil_b")], [false, false]);
});

test("closing only a folder inside an open project takes the files of that folder off, and leaves the others of the project", async () => {
  const r = await rig();
  for (const id of ["fil_a", "fil_adeep"]) await r.place(id);
  await audienceSet(r.as("usr_bea"), { resource: { type: "folder", id: "fld_adeep" }, audience: "added" });
  assert.deepEqual([r.cyReads("fil_a"), r.cyReads("fil_adeep")], [true, false]);
  assert.deepEqual([r.home("fil_a"), r.home("fil_adeep")], [r.shelf, "fld_adeep"]);
});

test("a folder that starts to follow a closed record takes its files off too", async () => {
  const r = await rig();
  r.store.resources.get("fld_b")!.parentId = "spc_test";
  r.store.bump();
  await r.place("fil_b");
  await audienceSet(r.as("usr_bea"), { resource: { type: "record", id: "rec_b" }, audience: "added" });
  assert.equal(r.home("fil_b"), r.shelf, "it does not belong to the record yet");
  await audienceSet(r.host, { resource: { type: "folder", id: "fld_b" }, follows: "rec_b" });
  assert.equal(r.cyReads("fil_b"), false);
});

test("a file that moved into another project while on a shelf stays there when it is taken off", async () => {
  const r = await rig();
  await r.place("fil_a");
  // files.move: the host writes the new folder on the file (host/src/gateway/resources.ts MOVES)
  r.store.resources.get("fil_a")!.parentId = "fld_b";
  r.store.bump();
  await audienceSet(r.as("usr_bea"), { resource: { type: "record", id: "rec_b" }, audience: "added" });
  assert.equal(r.cyReads("fil_a"), false);
  await foldersUnplace(r.as("usr_bea"), { resource: { type: "file", id: "fil_a" } });
  assert.equal(r.home("fil_a"), "fld_b");
  assert.equal(r.cyReads("fil_a"), false);
});

test("what does not belong to the closed project stays on the shelf: a file that moved to an open one, and a file from a private folder", async () => {
  const r = await rig();
  r.store.resources.set("fld_mine", { id: "fld_mine", type: "folder", parentId: null, label: "public", ownerId: "usr_bea", holds: 0 });
  r.store.resources.set("fil_mine", { id: "fil_mine", type: "file", parentId: "fld_mine", label: "public", ownerId: "usr_bea", holds: 0 });
  r.store.bump();
  await r.place("fil_mine");
  await r.place("fil_a");
  r.store.resources.get("fil_a")!.parentId = "fld_b";
  r.store.bump();
  await audienceSet(r.as("usr_bea"), { resource: { type: "record", id: "rec_a" }, audience: "added" });
  assert.deepEqual([r.home("fil_mine"), r.home("fil_a")], [r.shelf, "fld_b"]);
  assert.equal(r.cyReads("fil_mine"), true);
  assert.equal(r.events.some((e) => e.name === "item.moved" && !("toFolderId" in (e.payload as object))), false, "nothing is said to have moved");
});

// ---- the first start after the update: what was moved or closed before

/** The state an older version left: the folder hangs under another one. */
async function wandered(closeIt: boolean, into: string) {
  const r = await rig();
  if (closeIt) await audienceSet(r.as("usr_bea"), { resource: { type: "record", id: "rec_a" }, audience: "added" });
  r.store.resources.set("fld_a", { ...r.store.resources.get("fld_a")!, parentId: into });
  r.store.invalidate();
  return r;
}
const PAIR = { folderId: "fld_a", recordId: "rec_a" };

test("a folder moved out of a closed project is tied back to it, and nobody else opens it any more", async () => {
  const r = await wandered(true, "fld_b");
  assert.equal(r.cyReads("fil_adeep"), true, "open where it was moved to");
  assert.deepEqual((await strays(r.host, { pairs: [PAIR, { folderId: "fld_b", recordId: "rec_b" }] })).strays, [PAIR]);
  assert.deepEqual(await tieBack(r.host, PAIR), { tied: true });
  assert.deepEqual([r.home("fld_a"), r.cyReads("fil_adeep"), r.cyReads("fil_b")], ["rec_a", false, true]);
  assert.deepEqual((await strays(r.host, { pairs: [PAIR] })).strays, [], "a second start finds nothing");
});

test("a folder that lies closed is not tied to an open project: that would open it", async () => {
  const r = await rig();
  await audienceSet(r.as("usr_bea"), { resource: { type: "folder", id: "fld_b" }, audience: "added" });
  r.store.resources.set("fld_a", { ...r.store.resources.get("fld_a")!, parentId: "fld_b" });
  r.store.invalidate();
  assert.equal(r.cyReads("fil_a"), false);
  assert.deepEqual(await tieBack(r.host, PAIR), { tied: false });
  assert.deepEqual([r.home("fld_a"), r.cyReads("fil_a")], ["fld_b", false], "nothing changed");
});

test("an open project's folder is tied back only when nobody loses anything", async () => {
  const same = await wandered(false, "fld_b");
  assert.deepEqual(await tieBack(same.host, PAIR), { tied: true });
  const r = await wandered(false, "fld_b");
  await share(r.as("usr_ada"), { resource: { type: "folder", id: "fld_b" }, subject: { kind: "person", id: "usr_cy" }, level: "edit" });
  assert.deepEqual(await tieBack(r.host, PAIR), { tied: false });
  assert.equal(r.home("fld_a"), "fld_b");
});

test("a folder whose audience a person chose is not looked at", async () => {
  const r = await wandered(true, "fld_b");
  const f = r.store.resources.get("fld_a")!;
  r.store.resources.set("fld_a", { ...f, row: { ...f.row, audienceChosen: true } });
  assert.deepEqual((await strays(r.host, { pairs: [PAIR] })).strays, []);
});

test("a file left on a shelf by a project closed before comes off at the start", async () => {
  const r = await rig();
  await r.place("fil_a");
  const rec = r.store.resources.get("rec_a")!;
  r.store.resources.set("rec_a", { ...rec, row: { ...rec.row, audience: "added" } });
  r.store.invalidate();
  assert.equal(r.cyReads("fil_a"), true, "as the older version left it");
  await strays(r.host, { pairs: [] });
  assert.deepEqual([r.home("fil_a"), r.cyReads("fil_a")], ["fld_a", false]);
});

test("a closed project somebody was added to does not get a folder back that they could not open where it lay", async () => {
  const r = await wandered(true, "fld_b");
  await share(r.as("usr_bea"), { resource: { type: "record", id: "rec_a" }, subject: { kind: "person", id: "usr_cy" }, level: "view" });
  await audienceSet(r.as("usr_bea"), { resource: { type: "folder", id: "fld_b" }, audience: "added" });
  assert.equal(r.cyReads("fil_a"), false);
  assert.deepEqual(await tieBack(r.host, PAIR), { tied: false });
  assert.deepEqual([r.home("fld_a"), r.cyReads("fil_a")], ["fld_b", false]);
});

test("a folder that lay in a Restricted place is not tied back where that mark would be lost, also not for what is in it", async () => {
  const r = await wandered(true, "fld_b");
  r.store.resources.set("fld_b", { ...r.store.resources.get("fld_b")!, label: "restricted" });
  r.store.bump();
  assert.deepEqual(await tieBack(r.host, PAIR), { tied: false });
  assert.equal(r.home("fld_a"), "fld_b");
  // everybody is cleared for it, so nobody would gain anything today: the mark alone is reason enough
  for (const id of ["usr_ada", "usr_bea", "usr_cy"]) r.store.setRoles(id, ["rol_owner"]);
  r.store.bump();
  assert.deepEqual(await tieBack(r.host, PAIR), { tied: false });
  // the record is Restricted itself: nothing is lost
  r.store.resources.set("rec_a", { ...r.store.resources.get("rec_a")!, label: "restricted" });
  r.store.bump();
  assert.deepEqual(await tieBack(r.host, PAIR), { tied: true });
});

test("a closed project's folder that everybody could open leaves the open place, also when the Space's admins and the people added to it then may do more", async () => {
  const r = await wandered(true, "fld_b");
  r.store.grants.set("gnt_rol_owner", { ...r.store.grants.get("gnt_rol_owner")!, level: "view" });
  putPrincipal(r.store, { id: "usr_dov", kind: "person", name: "usr_dov" });
  r.store.setRoles("usr_dov", ["rol_member"]);
  r.store.bump();
  await share(r.as("usr_bea"), { resource: { type: "record", id: "rec_a" }, subject: { kind: "person", id: "usr_cy" }, level: "edit" });
  const level = (who: string): string | null => levelFor(r.store, who, r.store.resources.get("fil_a")!, NOW);
  assert.deepEqual([level("usr_ada"), level("usr_cy"), level("usr_dov")], ["view", "view", "view"], "everybody only reads it where it lies");
  assert.deepEqual(await tieBack(r.host, PAIR), { tied: true });
  assert.equal(r.home("fld_a"), "rec_a");
  assert.equal(level("usr_dov"), null, "the company no longer opens it");
  assert.equal(level("usr_ada"), "manage");
  assert.equal(level("usr_cy"), "edit");
});

test("more rights for somebody are no reason to move it when nobody is shut out by that", async () => {
  const r = await wandered(true, "fld_b");
  for (const id of ["usr_bea", "usr_cy"]) await share(r.as("usr_bea"), { resource: { type: "record", id: "rec_a" }, subject: { kind: "person", id }, level: "edit" });
  assert.deepEqual(await tieBack(r.host, PAIR), { tied: false });
  assert.equal(r.home("fld_a"), "fld_b");
});

test("the Space's admins, whom only their role lets in where it lies, do not count as somebody new", async () => {
  const r = await wandered(true, "fld_b");
  // as in a real Space: the built-in roles open things without a grant written down for them, and nobody shared the open place by hand
  r.store.grants.delete("gnt_rol_owner");
  r.store.grants.delete("gnt_rol_member");
  for (const [id, role] of [["usr_dov", "rol_admin"], ["usr_eve", "rol_member"]] as const) {
    putPrincipal(r.store, { id, kind: "person", name: id });
    r.store.setRoles(id, [role]);
  }
  await share(r.as("usr_bea"), { resource: { type: "record", id: "rec_a" }, subject: { kind: "person", id: "usr_eve" }, level: "view" });
  r.store.bump();
  assert.deepEqual(await tieBack(r.host, PAIR), { tied: true });
  assert.equal(r.home("fld_a"), "rec_a");
});

test("a role alone opens nothing that is closed: whoever could not read it where it lay still stops it", async () => {
  const r = await wandered(true, "fld_b");
  r.store.grants.delete("gnt_rol_member");
  await audienceSet(r.as("usr_bea"), { resource: { type: "folder", id: "fld_b" }, audience: "added" });
  await share(r.as("usr_bea"), { resource: { type: "record", id: "rec_a" }, subject: { kind: "person", id: "usr_cy" }, level: "view" });
  r.store.bump();
  assert.deepEqual(await tieBack(r.host, PAIR), { tied: false });
});
