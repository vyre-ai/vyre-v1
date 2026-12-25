// Who can open the post an agent is about to write: the door asks a person only when somebody among them may not open what the agent read.
// @reads /generated/registry.json
import test from "node:test";
import assert from "node:assert/strict";
import { failed, harness } from "../fixtures/harness.ts";
import { readers } from "../handlers/readers.ts";

const BOSS = "usr_boss", COLLEAGUE = "usr_colleague", GUEST = "usr_guest", PROJECT = "prj_calls", OTHER = "prj_other";
// the colleague is staff and not in the project; the guest is in the project and not staff
const w = harness({ projects: { [PROJECT]: [BOSS, GUEST], [OTHER]: [BOSS] }, guests: [GUEST], threads: { thr_calls: { projectId: PROJECT, reach: "project", people: [BOSS] } } });
const door = (cap: string, input: Record<string, unknown>) => readers({ ...w.ctx(cap, BOSS), everyone: () => [BOSS, COLLEAGUE, GUEST] }, { cap, person: BOSS, agent: "agt_rook", thread: "thr_calls", input });
const post = (input: { place: "everyone" | "project" | "me"; projectId?: string }) => door("forum.post", input);

test("an agent's post for everyone, or in a project its chat is not in, is refused before anybody is asked", async () => {
  assert.equal(await failed(post({ place: "everyone" })), "permission.no_grant");
  assert.equal(await failed(post({ place: "project", projectId: OTHER })), "permission.no_grant");
});

test("a project post, and a reply to one, is read by the staff who can open that project, and by no guest", async () => {
  assert.deepEqual(await post({ place: "project", projectId: PROJECT }), [BOSS]);
  const { postId } = (await w.call("forum.post", { place: "project", projectId: PROJECT, body: "Kickoff" }, BOSS)).post;
  assert.deepEqual(await door("forum.reply", { postId }), [BOSS]);
});

test("a post only for its writer is read by them alone", async () => {
  assert.deepEqual(await post({ place: "me" }), [BOSS]);
});
