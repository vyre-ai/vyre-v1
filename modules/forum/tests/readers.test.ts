// Who can open the post an agent is about to write: the door asks a person only when somebody among them may not open what the agent read.
import test from "node:test";
import assert from "node:assert/strict";
import { readers } from "../handlers/readers.ts";

const BOSS = "usr_boss", COLLEAGUE = "usr_colleague", GUEST = "usr_guest", PROJECT = "prj_calls";
const ctx = {
  space: "spc_test",
  everyone: () => [BOSS, COLLEAGUE, GUEST],
  // the colleague is staff and not in the project; the guest is in the project and not staff
  mayAll: ([person]: string[], _action: unknown, r: { type: string }) => (r.type === "space" ? person !== GUEST : person !== COLLEAGUE),
  db: { all: () => [{ place: "project", project_id: PROJECT, person: BOSS }] },
} as unknown as Parameters<typeof readers>[0];
const post = (input: { place: "everyone" | "project" | "me"; projectId?: string }) => readers(ctx, { cap: "forum.post", person: BOSS, input });

test("a post for everyone is read by everyone on the staff, not only by its writer, and by no guest", () => {
  assert.deepEqual(post({ place: "everyone" }), [BOSS, COLLEAGUE]);
});

test("a project post, and a reply to one, is read by the staff who can open that project", () => {
  assert.deepEqual(post({ place: "project", projectId: PROJECT }), [BOSS]);
  assert.deepEqual(readers(ctx, { cap: "forum.reply", person: BOSS, input: { postId: "pst_1" } }), [BOSS]);
});

test("a post only for its writer is read by them alone", () => {
  assert.deepEqual(post({ place: "me" }), [BOSS]);
});
