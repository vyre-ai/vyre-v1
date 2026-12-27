import assert from "node:assert/strict";
import { test } from "node:test";
import type { ClosedCtx } from "../lib/closed-words.ts";
import { pastOwnProject } from "../lib/own-project.ts";

const chat = { reach: "project", projectId: "prj_1", recordId: "rec_1", folderId: "fld_1", channelId: "chn_1" };
const read = (type: string, id: string): { type: string; id: string } => ({ type, id });
const OWN = [read("thread", "thr_1"), read("channel", "chn_1"), read("record", "rec_1"), read("folder", "fld_1"), read("project", "prj_1")];
const ELSEWHERE = read("channel", "chn_9");
const ctx = (more: Partial<ClosedCtx> = {}, thread: object = chat): ClosedCtx =>
  ({ everyone: () => ["usr_ann", "usr_bob", "usr_gus"], members: () => ["usr_ann", "usr_bob"], mayAll: (people: readonly string[]) => !people.includes("usr_gus"), readsChat: () => false, nothingMissing: () => true, call: async () => ({ thread }), ...more }) as ClosedCtx;
const into = { home: "thr_1", asker: "usr_ann", land: { places: [{ type: "folder", id: "fld_1" }], people: [] } };
const left = async (c: ClosedCtx, i = into): Promise<readonly { id: string | null }[]> => pastOwnProject(c, i, [...OWN, ELSEWHERE]);

test("saved into its own project's folder, the chat's own words are not judged, and what was read elsewhere still is", async () => {
  assert.deepEqual(await left(ctx()), [ELSEWHERE]);
});

test("a guest who reads the folder and is not in the chat keeps the question; one who is in the chat does not", async () => {
  const guest = ctx({ mayAll: () => true });
  assert.equal((await left(guest)).length, OWN.length + 1);
  assert.deepEqual(await left(ctx({ mayAll: () => true, readsChat: () => true })), [ELSEWHERE]);
});

test("saved anywhere else, from a chat that is not the project's, or not known: everything is judged", async () => {
  const all = OWN.length + 1;
  assert.equal((await left(ctx(), { ...into, land: { places: [{ type: "folder", id: "fld_2" }], people: [] } })).length, all);
  assert.equal((await left(ctx(), { ...into, land: { places: [{ type: "channel", id: "chn_1" }], people: [] } })).length, all);
  assert.equal((await left(ctx(), { ...into, land: { places: [{ type: "folder", id: "fld_1" }], people: ["usr_bob"] } })).length, all);
  assert.equal((await left(ctx({}, { ...chat, reach: "private" }))).length, all);
  assert.equal((await left(ctx({ call: async () => Promise.reject(new Error("no")) }))).length, all);
  assert.equal((await left(ctx(), { ...into, home: undefined as unknown as string })).length, all);
});

test("a folder or file somewhere inside the project's folder is the project's too; one beside it is not", async () => {
  const inside = { ...into, land: { places: [{ type: "folder", id: "fld_sub" }], people: [] } };
  assert.deepEqual(await left(ctx(), { ...inside, under: { fld_sub: ["fld_sub", "fld_1", "fld_root"] } } as typeof into), [ELSEWHERE]);
  assert.equal((await left(ctx(), { ...inside, under: { fld_sub: ["fld_sub", "fld_root"] } } as typeof into)).length, OWN.length + 1);
});
