// A post as a job: a person makes a task of it, and only who may open the task sees it under the post.
// @reads /generated/registry.json
import test from "node:test";
import assert from "node:assert/strict";
import { failed, harness } from "../fixtures/harness.ts";

const BOSS = "usr_boss", ANNA = "usr_anna", OWN = "prj_own";
const world = () => harness({ projects: { [OWN]: [BOSS, ANNA] }, threads: { thr_1: { projectId: OWN, reach: "project", people: [BOSS] } } });

test("a person makes a post into a job, once, and it shows under the post to who may open it", async () => {
  const w = world();
  const { postId } = (await w.call("forum.post", { body: "Send the October invoices\nAll of them", place: "project", projectId: OWN }, ANNA)).post;
  const { job } = await w.call("forum.make_job", { postId, agentId: "agt_rook", checkerAgentId: "agt_pip" }, BOSS);
  assert.deepEqual(job, { taskId: "tsk_made1", title: "Send the October invoices", state: "todo", assigned: { kind: "agent", id: "agt_rook" }, checker: { kind: "agent", id: "agt_pip" } });
  assert.equal(w.made[0]?.input.recordId, `rec_${OWN}`, "the job belongs to the project of the post");
  assert.equal(w.made[0]?.by, BOSS);
  assert.deepEqual((await w.call("forum.make_job", { postId }, ANNA)).job, job);
  assert.equal(w.made.length, 1, "a second press makes no second task");
  assert.deepEqual((await w.call("forum.get", { postId }, ANNA)).job, job);

  w.made[0]!.shut = [ANNA];
  assert.equal((await w.call("forum.get", { postId }, ANNA)).job, undefined);
  assert.equal(await failed(w.call("forum.make_job", { postId }, ANNA)), "validation.precondition_failed", "not overwritten by someone who may not open it");
  assert.equal(w.made.length, 1);

  w.made[0]!.shut = [];
  w.made[0]!.state = "canceled";
  assert.equal((await w.call("forum.make_job", { postId }, BOSS)).job.taskId, "tsk_made2", "a called off job can be made again");
});

test("a post in a closed topic cannot be a job yet", async () => {
  const w = world();
  const { postId } = (await w.call("forum.post", { body: "Pay the bonus", topic: "Salaries", topicFor: "me" }, BOSS)).post;
  assert.equal(await failed(w.call("forum.make_job", { postId }, BOSS)), "validation.precondition_failed");
  assert.equal(w.made.length, 0);
});

test("an agent cannot make a job, and nobody makes one of a post they may not read", async () => {
  const w = world();
  const { postId } = (await w.call("forum.post", { body: "Only mine", place: "me" }, BOSS)).post;
  assert.equal(await failed(w.call("forum.make_job", { postId }, w.agent(BOSS, "thr_1"))), "permission.no_grant");
  assert.equal(await failed(w.call("forum.make_job", { postId }, ANNA)), "validation.not_found");
  assert.equal(w.made.length, 0);
});
