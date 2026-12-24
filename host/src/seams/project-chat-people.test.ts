// Who is tried again when the host may not share a project's folder or channel: the person who pressed, never an agent.
import assert from "node:assert/strict";
import { test } from "node:test";
import { triesAsPerson } from "./project-chat-people.ts";

const refused = { cap: "projects.members.set", name: "access.share", byPerson: true, code: "permission.no_grant" };

test("a person whose project the host may not share is tried again with their own right", () => {
  assert.equal(triesAsPerson(refused), true);
  assert.equal(triesAsPerson({ ...refused, code: "permission.not_contained" }), true);
});

test("an agent is never tried again, whatever the refusal", () => {
  assert.equal(triesAsPerson({ ...refused, byPerson: false }), false);
  assert.equal(triesAsPerson({ ...refused, byPerson: false, code: "permission.not_contained" }), false);
});

test("nothing but giving a role is tried again, and only after a refusal of access", () => {
  assert.equal(triesAsPerson({ ...refused, cap: "projects.create" }), false);
  assert.equal(triesAsPerson({ ...refused, name: "access.unshare" }), false);
  assert.equal(triesAsPerson({ ...refused, code: "validation.not_found" }), false);
  assert.equal(triesAsPerson({ ...refused, code: undefined }), false);
});
