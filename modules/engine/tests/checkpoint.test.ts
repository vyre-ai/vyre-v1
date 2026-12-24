// The checkpoint's two safeguards (handlers/checkpoint.ts): the ask a parked turn raises, whose answer lets it go on, and the person's rule for how long a turn may run, which an agent cannot change.
import test from "node:test";
import assert from "node:assert/strict";
import { checkpointGet, checkpointSet, effectiveCeiling, findAsk, forgetAsks, raiseCheckpointAsk, rememberAsk, resumeOnAnswer } from "../handlers/checkpoint.ts";
import type { Ask } from "../handlers/checkpoint.ts";
import { harness } from "../fixtures/harness.ts";
import { turnCeiling } from "../../../lib/stuck-rule.ts";
import type { EngineCtx } from "../projections.ts";

const DEFAULT = turnCeiling("");
const inProject = (ctx: EngineCtx, projectId: string | null): EngineCtx => ({
  ...ctx,
  call: async (cap, input) =>
    cap === "threads.get" ? { thread: projectId === null ? {} : { scopeType: "project", scopeId: projectId } } : ctx.call!(cap, input),
});

test("with no rule the default stands: 200 steps and 2,000,000 tokens", async () => {
  const h = harness();
  assert.deepEqual(await checkpointGet(h.ctx, { threadId: "thr_1" }), { from: "default", steps: DEFAULT.steps, tokens: DEFAULT.tokens, off: false });
  assert.equal(DEFAULT.steps, 200);
  assert.equal(DEFAULT.tokens, 2_000_000);
});

test("a person's rule for the Space, then one for a project, which wins in that project only; clearing puts the default back", async () => {
  const h = harness();
  checkpointSet(h.ctx, { scope: "space", steps: 400 });
  assert.deepEqual(await effectiveCeiling(inProject(h.ctx, "prj_a"), "thr_1"), { from: "space", steps: 400, tokens: DEFAULT.tokens, off: false });
  checkpointSet(h.ctx, { scope: "project", scopeId: "prj_a", steps: 50, tokens: 500_000 });
  assert.deepEqual(await effectiveCeiling(inProject(h.ctx, "prj_a"), "thr_1"), { from: "project", steps: 50, tokens: 500_000, off: false });
  assert.equal((await effectiveCeiling(inProject(h.ctx, "prj_b"), "thr_2")).from, "space", "another project has the Space's rule");
  assert.equal((await effectiveCeiling(inProject(h.ctx, null), "thr_3")).from, "space", "a chat with no project too");
  checkpointSet(h.ctx, { scope: "project", scopeId: "prj_a", clear: true });
  assert.equal((await effectiveCeiling(inProject(h.ctx, "prj_a"), "thr_1")).from, "space");
  checkpointSet(h.ctx, { scope: "space", off: true });
  assert.equal((await effectiveCeiling(h.ctx, "thr_1")).off, true, "no ceiling at all, when a person says so");
  checkpointSet(h.ctx, { scope: "space", clear: true });
  assert.equal((await effectiveCeiling(h.ctx, "thr_1")).from, "default");
});

test("an agent cannot set the rule, whoever it acts for; a person can; a silly number is refused; the change is told as an event", () => {
  const agent = harness({ principal: { kind: "agent", id: "agt_intake" } });
  assert.throws(() => checkpointSet(agent.ctx, { scope: "space", off: true }), /Only a person/);
  assert.throws(() => checkpointSet({ ...agent.ctx, actingFor: "usr_dana" } as EngineCtx, { scope: "space", steps: 100_000 }), /Only a person/);
  const person = harness();
  assert.throws(() => checkpointSet(person.ctx, { scope: "space", steps: 3 }), /at least 10/);
  assert.throws(() => checkpointSet(person.ctx, { scope: "project" }), /Name the project/);
  checkpointSet(person.ctx, { scope: "space", steps: 100 });
  assert.equal(person.emitted.filter((e) => e.name === "checkpoint.rule_changed").length, 1);
  return checkpointGet(agent.ctx, { threadId: "thr_1" }).then((r) => assert.equal(r.from, "default", "the agent's refused call changed nothing"));
});

const turn = (over: Record<string, unknown> = {}) => ({ id: "turn_1", threadId: "thr_1", agentId: "agt_intake", asker: "usr_dana", qseq: 4, tokensIn: 5000, tokensOut: 400, info: { account: { kind: "api_key" } }, ...over });

test("the ask: one question to the person the turn runs for, in the chat's group, with a Continue, recorded by its task id; urgent only when the turn was spending", async () => {
  const made: Array<{ cap: string; input: Record<string, any>; as?: string }> = []; // standard-ok: a test reads the untyped JSON of a request body
  const kept: Ask[] = [];
  const call = async (cap: string, input: unknown, as?: string): Promise<unknown> => (made.push({ cap, input: input as Record<string, any>, ...(as ? { as } : {}) }), { task: { id: `tsk_${made.length}` } }); // standard-ok: a test reads the untyped JSON of a request body
  await raiseCheckpointAsk(call, turn(), "Mira", "run_node1", (a) => kept.push(a));
  await raiseCheckpointAsk(call, turn({ id: "turn_2", info: { account: { kind: "subscription" } } }), "Mira", undefined, (a) => kept.push(a));
  const [spend, flat] = made.map((m) => m.input);
  assert.equal(made[0]!.cap, "tasks.create");
  assert.equal(spend!.kind, "answer", "a question, not an approval");
  assert.equal(spend!.title, "Mira stopped to ask: keep going?");
  assert.deepEqual(spend!.assigned, { kind: "person", id: "usr_dana" });
  assert.deepEqual(spend!.source, { kind: "chat", id: "thr_1" });
  assert.deepEqual(spend!.actions, [{ key: "answer", label: "Continue" }]);
  assert.equal(spend!.priority, "urgent");
  assert.equal(flat!.priority, "normal");
  assert.match(String(spend!.idempotencyKey), /^checkpoint:turn_1:b_[0-9a-f-]+$/, "named by the turn and by something an agent cannot know");
  assert.deepEqual(spend!.notes, { "engine.checkpoint.ask": "turn_1" }, "a note that says it is the engine's own question, which only the engine may write; what the answer may resume is in the engine's table");
  assert.equal(made[0]!.as, undefined, "the engine asks as itself, not as the agent");
  assert.equal(spend!.gate, undefined, "no Gate: it is a question and not an effect");
  assert.deepEqual(kept, [
    { taskId: "tsk_1", threadId: "thr_1", agentId: "agt_intake", nodeId: "run_node1", qseq: 4, asker: "usr_dana" },
    { taskId: "tsk_2", threadId: "thr_1", agentId: "agt_intake", nodeId: "", qseq: 4, asker: "usr_dana" },
  ], "both are recorded by task id; the second turn had no node");
});

const ask: Ask = { taskId: "tsk_ck", threadId: "thr_1", agentId: "agt_intake", nodeId: "run_node1", qseq: 4, asker: "usr_dana" };
function rig(finishedBy: string | null, type = "transitioned:done") {
  const calls: Array<{ cap: string; input: Record<string, unknown>; as?: string }> = [];
  const call = async (cap: string, input: unknown, as?: string): Promise<unknown> => {
    calls.push({ cap, input: input as Record<string, unknown>, ...(as ? { as } : {}) });
    return cap === "tasks.history" ? { entries: finishedBy === null ? [] : [{ type, by: finishedBy }, { type: "created", by: "agt_intake" }] } : {};
  };
  return { calls, call, find: (id: string) => (id === ask.taskId ? ask : undefined) };
}

test("the answer: finishing the engine's own ask, by the person it was put to, resumes the parked turn through its node as that person, once", async () => {
  const r = rig("usr_dana");
  assert.equal(await resumeOnAnswer(r.call, { payload: { taskId: "tsk_ck", to: "done" } }, r.find), true);
  assert.deepEqual(r.calls.filter((c) => c.cap === "runs.node.control"), [{ cap: "runs.node.control", input: { runId: "run_node1", action: "resume" }, as: "usr_dana" }]);
  assert.equal(await resumeOnAnswer(rig("usr_dana", "completed").call, { payload: { taskId: "tsk_ck", to: "done" } }, r.find), true, "answered with the card's own action");
});

test("nothing else resumes a turn: a task the engine did not raise, one finished by someone else, one not finished, and an agent's forged task with the same notes", async () => {
  const forged = rig("agt_evil");
  assert.equal(await resumeOnAnswer(forged.call, { payload: { taskId: "tsk_forged", to: "done" } }, forged.find), false, "not in the engine's table");
  assert.equal(forged.calls.length, 0, "not even asked about");
  const other = rig("usr_eve");
  assert.equal(await resumeOnAnswer(other.call, { payload: { taskId: "tsk_ck", to: "done" } }, other.find), false, "finished by someone it was not put to");
  const agent = rig("agt_intake");
  assert.equal(await resumeOnAnswer(agent.call, { payload: { taskId: "tsk_ck", to: "done" } }, agent.find), false, "finished by the agent that asked");
  const open = rig("usr_dana");
  assert.equal(await resumeOnAnswer(open.call, { payload: { taskId: "tsk_ck", to: "doing" } }, open.find), false, "not finished");
  const none = rig(null);
  assert.equal(await resumeOnAnswer(none.call, { payload: { taskId: "tsk_ck", to: "done" } }, none.find), false, "no record of who finished it");
  for (const x of [forged, other, agent, open, none]) assert.ok(!x.calls.some((c) => c.cap === "runs.node.control" || c.cap === "engine.resume_paused"), "no resume of any kind");
});

test("a parked turn with no node is asked about too: its asker's answer resumes that one queue row, through engine.resume_paused with its queue number, once", async () => {
  const noNode: Ask = { ...ask, taskId: "tsk_nn", nodeId: "" };
  const r = rig("usr_dana");
  assert.equal(await resumeOnAnswer(r.call, { payload: { taskId: "tsk_nn", to: "done" } }, () => noNode), true);
  assert.deepEqual(r.calls.filter((c) => c.cap === "engine.resume_paused"), [{ cap: "engine.resume_paused", input: { threadId: "thr_1", agentId: "agt_intake", qseq: 4 } }]);
  assert.ok(!r.calls.some((c) => c.cap === "runs.node.control"));
  const other = rig("usr_eve");
  assert.equal(await resumeOnAnswer(other.call, { payload: { taskId: "tsk_nn", to: "done" } }, () => noNode), false, "someone else answering does nothing");
  assert.ok(!other.calls.some((c) => c.cap === "engine.resume_paused"));
});

test("the path never resumes a turn paused for a spend limit: it has no call to engine.resume_paused at all, and a node already continued is a no-op", async () => {
  const r = rig("usr_dana");
  const refused = async (cap: string, input: unknown, as?: string): Promise<unknown> => {
    if (cap === "runs.node.control") throw new Error("not paused any more");
    return r.call(cap, input, as);
  };
  assert.equal(await resumeOnAnswer(refused, { payload: { taskId: "tsk_ck", to: "done" } }, r.find), false);
  assert.ok(!r.calls.some((c) => c.cap === "engine.resume_paused"), "a turn with a node never goes through the engine's resume");
});

test("the asks are kept in the engine's table by task id and go with their chat", () => {
  const h = harness();
  rememberAsk(h.ctx.db, ask, 1);
  assert.deepEqual(findAsk(h.ctx.db, "tsk_ck"), ask);
  assert.equal(findAsk(h.ctx.db, "tsk_other"), undefined);
  forgetAsks(h.ctx.db, "thr_1");
  assert.equal(findAsk(h.ctx.db, "tsk_ck"), undefined);
});

test("an ask put to something that is not a person continues nothing, even when that is who finished it", async () => {
  const r = rig("agt_intake");
  const agentAsk = { ...ask, asker: "agt_intake" };
  assert.equal(await resumeOnAnswer(r.call, { payload: { taskId: "tsk_ck", to: "done" } }, () => agentAsk), false);
  assert.ok(!r.calls.some((c) => c.cap === "runs.node.control"));
});
