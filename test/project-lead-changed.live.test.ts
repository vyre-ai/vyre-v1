// A project page whose lead is changed: the person replaced no longer holds the page's folder as its lead. A booted server, because the server itself has to be allowed to take its own copy back.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { bootReach, PEOPLE, type Reach } from "./support/reach-kit.ts";

const type = "project";
let r: Reach;
before(async () => {
  r = await bootReach();
});
after(async () => {
  await r?.stop();
});
const pump = async (): Promise<void> => {
  for (let i = 0; i < 8; i++) await r.d.hooks?.pump?.();
};

test("a replaced lead loses the folder", async () => {
  const { record } = await r.must("owner", "records.create", { type, fields: { title: "Changed lead" } });
  await pump();
  await r.must("owner", "records.update", { type, recordId: record.id, patch: { lead: PEOPLE.member } });
  await pump();
  const got = await r.must("owner", "records.get", { type, recordId: record.id });
  const parentId = got.record.fields.folder as string;
  await r.must("owner", "access.audience_set", { resource: { type: "folder", id: parentId }, audience: "added" });
  const add = async (name: string): Promise<number> => (await r.as("member", "files.folder.create", { parentId, name })).status;
  assert.equal(await add("While lead"), 200);
  await r.must("owner", "records.update", { type, recordId: record.id, patch: { lead: PEOPLE.owner } });
  await pump();
  assert.equal(await add("After"), 403);
});

test("a member who writes their own name in the lead field does not get a closed folder", async () => {
  const { record } = await r.must("owner", "records.create", { type, fields: { title: "Self lead" } });
  await pump();
  const got = await r.must("owner", "records.get", { type, recordId: record.id });
  const parentId = got.record.fields.folder as string;
  await r.must("owner", "access.audience_set", { resource: { type: "folder", id: parentId }, audience: "added" });
  await r.as("member", "records.update", { type, recordId: record.id, patch: { lead: PEOPLE.member } });
  await pump();
  assert.equal((await r.as("member", "files.folder.create", { parentId, name: "Self" })).status, 403);
});
