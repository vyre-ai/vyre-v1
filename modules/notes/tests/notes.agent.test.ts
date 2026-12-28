// What an agent does with a note for its person: share, delete, bring back and hand over, only where that note may be read, and never more than the person may.
// @reads /generated/registry.json
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ALINA, failed, harness, ME } from "../fixtures/harness.ts";

const threads = {
  thr_mine: { starter: ME }, // my own chat with my Assistant
  thr_alina: { starter: ALINA }, // Alina's own chat
  thr_both: { starter: ME, members: [ALINA] }, // a chat with Alina in it
  thr_labs: { channelId: "chn_labs" }, // a public channel
};
const channels = { chn_labs: { visibility: "public" as const, members: [ME, ALINA] } };
const world = () => harness({ threads, channels, pages: {} });

test("an agent shares, deletes, brings back and hands over its person's note in the person's own chat", async () => {
  const w = world();
  const a = (await w.call("notes.create", { title: "Field list", body: "County, stage" })).note;
  const mine = w.agent(ME, "thr_mine");
  await w.call("notes.share", { noteId: a.noteId, people: [{ personId: ALINA, role: "view" }] }, mine);
  assert.equal((await w.call("notes.get", { noteId: a.noteId }, ALINA)).note.noteId, a.noteId);
  assert.equal((await w.call("notes.delete", { noteId: a.noteId }, mine)).deleted, true);
  assert.equal(await failed(w.call("notes.get", { noteId: a.noteId })), "validation.not_found");
  assert.equal((await w.call("notes.restore", { noteId: a.noteId }, mine)).note.noteId, a.noteId);
  await w.call("notes.set_owner", { noteId: a.noteId, personId: ALINA }, mine);
  assert.equal((await w.call("notes.get", { noteId: a.noteId }, ALINA)).note.mine, true);
});

test("an agent does none of that where others read along, for somebody else, or in no chat", async () => {
  const w = world();
  const a = (await w.call("notes.create", { title: "Private", body: "Only mine" })).note;
  const acts: [string, Record<string, unknown>][] = [
    ["notes.share", { noteId: a.noteId, space: "view" }],
    ["notes.set_owner", { noteId: a.noteId, personId: ALINA }],
    ["notes.delete", { noteId: a.noteId }],
  ];
  const outside = [w.agent(ME, "thr_labs"), w.agent(ME, "thr_both"), w.agent(ME), w.agent(ALINA, "thr_alina")];
  for (const who of outside)
    for (const [cap, input] of acts) assert.equal(await failed(w.call(cap, input, who)), "validation.not_found", cap);
  assert.equal((await w.call("notes.get", { noteId: a.noteId })).note.share.space, "off", "nothing changed");
  await w.call("notes.delete", { noteId: a.noteId });
  for (const who of outside)
    assert.equal(await failed(w.call("notes.restore", { noteId: a.noteId }, who)), "validation.not_found");
});

test("the agent of someone a note is shared with takes it off their own list only, and may not share it on", async () => {
  const w = world();
  const a = (await w.call("notes.create", { title: "Shared", body: "For both" })).note;
  await w.call("notes.share", { noteId: a.noteId, people: [{ personId: ALINA, role: "edit" }] });
  const hers = w.agent(ALINA, "thr_alina");
  assert.equal(await failed(w.call("notes.share", { noteId: a.noteId, space: "view" }, hers)), "permission.no_grant");
  assert.equal(await failed(w.call("notes.set_owner", { noteId: a.noteId, personId: ALINA }, hers)), "permission.no_grant");
  await w.call("notes.delete", { noteId: a.noteId }, hers);
  assert.equal((await w.call("notes.get", { noteId: a.noteId })).note.noteId, a.noteId, "the owner keeps it");
  assert.equal(await failed(w.call("notes.get", { noteId: a.noteId }, ALINA)), "validation.not_found");
  assert.equal((await w.call("notes.restore", { noteId: a.noteId }, hers)).note.noteId, a.noteId);
});

test("an agent's delete, share and handover of a note wait for a yes, and every such action is open to agents", () => {
  const reg = JSON.parse(readFileSync(new URL("../../../generated/registry.json", import.meta.url), "utf8"));
  const cap = (n: string) => reg.capabilities.find((c: { name: string }) => c.name === n);
  assert.deepEqual(cap("notes.delete").gate, { act: "delete", when: "actor.kind != 'person'" });
  assert.equal(cap("notes.share").gate.act, "authority");
  assert.equal(cap("notes.set_owner").gate.act, "transfer");
  for (const n of ["share", "set_owner", "delete", "restore", "to_task", "to_record"])
    assert.notEqual(cap(`notes.${n}`).agent, false, n);
});
