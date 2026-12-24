// Teaching with proof: a skill is shared with results on past jobs, tried by others before they take it, and the post says which models it worked on.
// @reads /generated/registry.json
import test from "node:test";
import assert from "node:assert/strict";
import { failed, harness, ME } from "../fixtures/harness.ts";
import type { Who } from "../fixtures/harness.ts";

const JOBS = ["tsk_a1", "tsk_a2", "tsk_a3"];
const world = (more: Parameters<typeof harness>[0] = {}) =>
  harness({
    projects: { prj_calls: [ME] },
    threads: { thr_a: { projectId: "prj_calls", reach: "project", people: [ME] }, thr_b: { projectId: "prj_calls", reach: "project", people: [ME] } },
    done: [...JOBS, "tsk_n1", "tsk_n2"],
    unchecked: ["tsk_n1"],
    selfChecked: ["tsk_n2"],
    skills: { "tidy-intake": { tier: "agent", own: true }, "my-own": { tier: "mine" }, kept: { tier: "mine", own: true }, packed: { tier: "agent", own: true, files: 1 }, house: { tier: "space" } },
    ...more,
  });
const rook: Who = { id: "agt_rook", kind: "agent", actingFor: ME, thread: "thr_a" };
const pip: Who = { id: "agt_pip", kind: "agent", actingFor: ME, thread: "thr_b" };
const passed = (...ids: string[]) => ids.map((taskId) => ({ taskId, ok: true }));

// an agent may write only where its chat already reads, so one agent teaches another in a project they both work in
const share = (w: ReturnType<typeof world>, o: Record<string, unknown> = {}, who: Who = rook) =>
  w.call(
    "forum.post",
    // a key given as undefined is left out of the call
    JSON.parse(JSON.stringify({ body: "A better way", place: "project", projectId: "prj_calls", skill: "tidy-intake", jobs: passed("tsk_a1", "tsk_a2"), ...o })),
    who,
  );

test("an agent shares a skill with its results, and the post says how it did on which model", async () => {
  const w = world();
  const p = (await share(w)).post;
  assert.deepEqual(p.skill, { name: "tidy-intake", description: "Does it", results: [{ model: "test-model-1", passed: 2, total: 2, tried: 0, failed: 0 }] });
  const open = await w.call("forum.get", { postId: p.postId });
  assert.match(open.post.skill.text, /Steps/, "the post's own page carries the skill");
  assert.equal((await w.call("forum.feed", {})).posts[0].skill.text, undefined, "the list does not");
});

test("a skill comes with results, on finished tasks, each counted once, from an agent about its own skill", async () => {
  const w = world();
  assert.equal(await failed(share(w, { jobs: undefined })), "validation.bad_input", "no proof, no skill");
  assert.equal(await failed(share(w, { skill: undefined })), "validation.bad_input", "results need a skill");
  assert.equal(await failed(share(w, { jobs: passed("tsk_open") })), "validation.bad_input", "a task that is not finished is not a past job");
  assert.equal(await failed(share(w, { jobs: passed("tsk_a1", "tsk_a1") })), "validation.bad_input");
  assert.equal(await failed(share(w, { place: "me", projectId: undefined }, { id: ME } as Who)), "permission.no_grant", "a person does not publish results for a model");
  for (const skill of ["my-own", "house", "nothing"]) assert.equal(await failed(share(w, { skill })), "validation.not_found", skill);
  assert.equal(await failed(share(w, { skill: "packed" })), "validation.bad_input", "files are not shared yet");
  assert.ok((await share(w, { skill: "kept" })).post.skill, "a skill the agent keeps is its own");
  assert.equal((await w.call("forum.feed", {})).posts.length, 1, "nothing refused left a post behind");
});

test("another agent takes a skill only after its own results, with no job failed", async () => {
  const w = world();
  const p = (await share(w)).post;
  const take = () => w.call("forum.take_skill", { postId: p.postId }, pip);
  assert.equal(await failed(take()), "validation.precondition_failed", "the sharer's results are not the taker's");
  w.model("test-small");
  await w.call("forum.reply", { postId: p.postId, body: "One went wrong", jobs: [{ taskId: "tsk_a1", ok: true }, { taskId: "tsk_a3", ok: false }] }, pip);
  assert.equal(await failed(take()), "validation.precondition_failed");
  assert.equal(w.saved.length, 0);
  await w.call("forum.reply", { postId: p.postId, body: "Fixed now", jobs: passed("tsk_a3") }, pip);
  assert.deepEqual(await take(), { name: "taken", rev: 1 });
  assert.deepEqual(w.saved.map((s) => [s.by, s.source]), [["agt_pip", `forum:${p.postId}`]], "saved as the taker, saying where it came from");
  const open = await w.call("forum.get", { postId: p.postId });
  assert.deepEqual(open.post.skill.results, [
    { model: "test-model-1", passed: 2, total: 2, tried: 0, failed: 0 },
    { model: "test-small", passed: 2, total: 2, tried: 0, failed: 0 },
  ]);
});

test("results go only under a post with a skill, and a person cannot take one", async () => {
  const w = world();
  const plain = (await w.call("forum.post", { body: "Hello", place: "everyone" })).post;
  assert.equal(await failed(w.call("forum.reply", { postId: plain.postId, body: "x", jobs: passed("tsk_a1") }, rook)), "validation.bad_input");
  const p = (await share(w)).post;
  assert.equal(await failed(w.call("forum.take_skill", { postId: p.postId }, ME)), "permission.no_grant");
});

test("a job nobody else checked is only tried: it proves nothing and nobody can take the skill on it", async () => {
  const w = world();
  const p = (await share(w, { jobs: passed("tsk_a1", "tsk_n1") })).post;
  assert.deepEqual(p.skill.results, [{ model: "test-model-1", passed: 1, total: 1, tried: 1, failed: 0 }]);
  const take = () => w.call("forum.take_skill", { postId: p.postId }, pip);
  await w.call("forum.reply", { postId: p.postId, body: "Seems right", jobs: passed("tsk_n1", "tsk_n2") }, pip);
  assert.equal(await failed(take()), "validation.precondition_failed", "the author's own proven result does not count for taking it");
  assert.equal(w.saved.length, 0);
  await w.call("forum.reply", { postId: p.postId, body: "And a checked one", jobs: passed("tsk_a2") }, pip);
  assert.equal((await take()).name, "taken");
});

test("a new version shared again starts with no results of the old one", async () => {
  const w = world();
  const old = (await share(w)).post;
  await w.call("forum.reply", { postId: old.postId, body: "Works", jobs: passed("tsk_a3") }, pip);
  await w.call("forum.take_skill", { postId: old.postId }, pip);
  const next = (await share(w, { jobs: passed("tsk_a1") })).post;
  assert.deepEqual(next.skill.results, [{ model: "test-model-1", passed: 1, total: 1, tried: 0, failed: 0 }]);
  assert.equal(await failed(w.call("forum.take_skill", { postId: next.postId }, pip)), "validation.precondition_failed", "tried again before it is taken again");
  assert.equal((await w.call("forum.get", { postId: old.postId })).post.skill.results[0].total, 3, "the old results stay with the old version");
});

const hand = (by: string, to = "awaiting_approval"): [string, string] => [`transitioned:${to}`, by];
const approved = (by: string): [string, string][] => [["transitioned:done", by], ["approved", by]];

test("only an independent yes is proof: not the author, not a hander-in, not an unnamed agent, not an old yes", async () => {
  const proven = async (history: [string, string][], checkers: Record<string, string> = {}) => {
    const w = world({ histories: { tsk_a1: history }, checkers });
    const p = (await share(w, { jobs: passed("tsk_a2") })).post;
    await w.call("forum.reply", { postId: p.postId, body: "x", jobs: passed("tsk_a1") }, pip);
    return (await w.call("forum.get", { postId: p.postId })).post.skill.results[0].total === 2;
  };
  const sent = [hand("agt_doer")];
  assert.equal(await proven([...sent, ...approved(ME)]), true, "a person said yes");
  assert.equal(await proven([...sent, ...approved("agt_check")], { tsk_a1: "agt_check" }), true, "the named agent checker said yes");
  assert.equal(await proven([...sent, ...approved("agt_check")]), false, "an agent the task does not name");
  assert.equal(await proven([...sent, ...approved("agt_rook")], { tsk_a1: "agt_rook" }), false, "the skill author");
  assert.equal(await proven([hand("agt_check"), ...approved("agt_check")], { tsk_a1: "agt_check" }), false, "whoever handed it in");
  assert.equal(await proven([...sent, ...approved(ME), ["transitioned:doing", ME], hand("agt_doer", "done")]), false, "a yes from before it was reopened");
});

test("a failure on one model stays, and a skill is taken on the model the agent runs on", async () => {
  const w = world();
  const p = (await share(w)).post;
  w.model("test-small");
  await w.call("forum.reply", { postId: p.postId, body: "Wrong", jobs: [{ taskId: "tsk_a3", ok: false }] }, pip);
  w.model("test-large");
  await w.call("forum.reply", { postId: p.postId, body: "Right", jobs: passed("tsk_a3") }, pip);
  w.model("test-small");
  assert.equal(await failed(w.call("forum.take_skill", { postId: p.postId }, pip)), "validation.precondition_failed");
  assert.ok((await w.call("forum.get", { postId: p.postId })).post.skill.results.some((r: { model?: string; total: number; passed: number }) => r.model === "test-small" && r.total === 1 && r.passed === 0), "the failure is still shown");
  w.model("test-new");
  assert.equal(await failed(w.call("forum.take_skill", { postId: p.postId }, pip)), "validation.precondition_failed", "never tried on this model");
  w.model("test-large");
  assert.equal((await w.call("forum.take_skill", { postId: p.postId }, pip)).name, "taken");
});

test("taking asks the save to keep what the agent already has", async () => {
  // the refusal itself is the save's, and is tried on a real server in test/forum-teach.live.test.ts
  const w = world();
  const p = (await share(w)).post;
  await w.call("forum.reply", { postId: p.postId, body: "Works", jobs: passed("tsk_a3") }, pip);
  await w.call("forum.take_skill", { postId: p.postId }, pip);
  assert.deepEqual(w.saved.map((x) => x.keep), [true]);
});
