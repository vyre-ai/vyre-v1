// engine.round.get: who is on each message, read from the queue (chat gap G56). Real queue rows in the harness's SQLite.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/harness.ts";
import type { EngineCtx } from "../projections.ts";
import { roundGet } from "../handlers/round.ts";
import { ensure, sqlQueue } from "../projections.ts";

const T = "thr_round";
const AGENTS: Record<string, { kind?: string; ownerId?: string }> = {
  agt_dex: {},
  agt_nova: {},
  agt_sol: {},
  agt_assist_dana: { kind: "assistant", ownerId: "usr_dana" },
};
/** The state alone: when each step happened has a test of its own. */
const states = (r: Awaited<ReturnType<typeof roundGet>>) =>
  r.rounds.map((x) => ({ messageId: x.messageId, agents: x.agents.map((a) => ({ agentId: a.agentId, state: a.state })) }));
/** The harness's ctx, reading agents.get from the table above and acting as `who`. */
const as = (h: ReturnType<typeof harness>, who: string): EngineCtx => ({
  ...h.ctx,
  principal: { kind: "person", id: who },
  async call(cap: string, input: unknown) {
    if (cap !== "agents.get") throw new Error(`unexpected ${cap}`);
    const a = AGENTS[String((input as { agentId: string }).agentId)];
    if (!a) throw new Error("no such agent");
    return { agent: a };
  },
});
function put(
  h: ReturnType<typeof harness>,
  qseq: number,
  message: string,
  agent: string,
  state: string,
  stop?: string,
) {
  h.ctx.db.run(
    "INSERT INTO engine_thread_queue (thread_id, qseq, kind, message_id, agent_id, from_principal, priority, state, enqueued_at, routine, steer, stop_reason) VALUES (?, ?, 'message', ?, ?, 'usr_dana', 0, ?, 1, 0, 0, ?)",
    T,
    qseq,
    message,
    agent,
    state,
    stop ?? null,
  );
}

// Rewritten 14 Nov 2026 (ARCH 6.2 changed: one turn per agent per thread). Two agents asked in one message run together, so both read working; a row waits only behind an earlier turn of its own agent,
// and then there is no one else to name ("Next after Dex" was true only while agents queued behind each other).
test("a message that asked two agents reads working for both; a later row of the same agent waits without naming another agent", async () => {
  const h = harness();
  ensure(h.ctx.db);
  put(h, 1, "msg_a", "agt_dex", "running");
  put(h, 2, "msg_a", "agt_nova", "running");
  put(h, 3, "msg_c", "agt_nova", "queued");
  const r = await roundGet(as(h, "usr_dana"), { threadId: T, messageIds: ["msg_a"] });
  assert.deepEqual(states(r), [
    {
      messageId: "msg_a",
      agents: [
        { agentId: "agt_dex", state: "working" },
        { agentId: "agt_nova", state: "working" },
      ],
    },
  ]);
  const later = await roundGet(as(h, "usr_dana"), { threadId: T, messageIds: ["msg_c"] });
  assert.deepEqual(states(later), [{ messageId: "msg_c", agents: [{ agentId: "agt_nova", state: "waiting" }] }]);
});

test("replied, stopped, and a row dropped unrun (no reason) is left out; a message nobody was asked by is absent", async () => {
  const h = harness();
  ensure(h.ctx.db);
  put(h, 1, "msg_b", "agt_dex", "done");
  put(h, 2, "msg_b", "agt_nova", "cancelled", "stop");
  put(h, 3, "msg_b", "agt_sol", "cancelled");
  const r = await roundGet(as(h, "usr_dana"), { threadId: T, messageIds: ["msg_b", "msg_none"] });
  assert.deepEqual(states(r), [
    {
      messageId: "msg_b",
      agents: [
        { agentId: "agt_dex", state: "replied" },
        { agentId: "agt_nova", state: "stopped" },
      ],
    },
  ]);
});

test("another chat's rows are never read", async () => {
  const h = harness();
  ensure(h.ctx.db);
  h.ctx.db.run(
    "INSERT INTO engine_thread_queue (thread_id, qseq, kind, message_id, agent_id, from_principal, priority, state, enqueued_at, routine, steer) VALUES ('thr_other', 1, 'message', 'msg_c', 'agt_dex', 'usr_x', 0, 'running', 1, 0, 0)",
  );
  assert.deepEqual((await roundGet(as(h, "usr_dana"), { threadId: T, messageIds: ["msg_c"] })).rounds, []);
});

test("a person's private Assistant is shown to its owner only: another member and a guest do not learn it is working", async () => {
  const h = harness();
  ensure(h.ctx.db);
  put(h, 1, "msg_d", "agt_assist_dana", "running");
  put(h, 2, "msg_d", "agt_dex", "running");
  const seen = async (who: string) =>
    (await roundGet(as(h, who), { threadId: T, messageIds: ["msg_d"] })).rounds[0]?.agents.map((a) => a.agentId);
  assert.deepEqual(await seen("usr_dana"), ["agt_assist_dana", "agt_dex"], "its owner sees it");
  assert.deepEqual(await seen("usr_maya"), ["agt_dex"], "a second member does not");
  assert.deepEqual(await seen("usr_guest"), ["agt_dex"], "a guest does not");
  // a round of the Assistant alone is not there for others at all
  put(h, 3, "msg_e", "agt_assist_dana", "running");
  assert.deepEqual((await roundGet(as(h, "usr_maya"), { threadId: T, messageIds: ["msg_e"] })).rounds, []);
  // an agent that cannot be read is left out, never named
  put(h, 4, "msg_f", "agt_unknown", "running");
  assert.deepEqual((await roundGet(as(h, "usr_dana"), { threadId: T, messageIds: ["msg_f"] })).rounds, []);
});

test("each message says when it was delivered, seen, picked up and done, also one read in the middle of a turn", async () => {
  const h = harness();
  ensure(h.ctx.db);
  let t = 1_000;
  const q = sqlQueue(h.ctx.db, () => t);
  const send = (messageId: string, steer: boolean) =>
    q.enqueue({ threadId: T, kind: "message", messageId, agentId: "agt_dex", from: "usr_dana", priority: 0, enqueuedAt: t, routine: false, steer }).qseq;
  const seen = async (messageId: string) =>
    (await roundGet(as(h, "usr_dana"), { threadId: T, messageIds: [messageId] })).rounds[0]?.agents[0];
  const first = send("msg_first", false);
  assert.deepEqual(await seen("msg_first"), { agentId: "agt_dex", state: "waiting", deliveredAt: 1_000 });
  t = 2_000;
  q.dequeue(T);
  t = 3_000;
  q.touch(T, first);
  t = 4_000;
  const extra = send("msg_extra", true);
  t = 5_000;
  q.fold(T, first, [extra]);
  assert.deepEqual(await seen("msg_extra"), {
    agentId: "agt_dex",
    state: "working",
    deliveredAt: 4_000,
    seenAt: 5_000,
    pickedAt: 5_000,
  });
  t = 6_000;
  q.setState(T, first, "done");
  assert.deepEqual(await seen("msg_first"), {
    agentId: "agt_dex",
    state: "replied",
    deliveredAt: 1_000,
    seenAt: 2_000,
    pickedAt: 3_000,
    doneAt: 6_000,
  });
  assert.equal((await seen("msg_extra"))?.doneAt, 6_000, "done with the work it was read in");
});

test("a message read into a turn that is then stopped is shown as stopped, with its times", async () => {
  const h = harness();
  ensure(h.ctx.db);
  const q = sqlQueue(h.ctx.db, () => 7);
  const add = (messageId: string) =>
    q.enqueue({ threadId: T, kind: "message", messageId, agentId: "agt_dex", from: "usr_dana", priority: 0, enqueuedAt: 1, routine: false, steer: false }).qseq;
  const a = add("msg_1");
  const b = add("msg_2");
  q.dequeue(T, (r) => r.qseq === b);
  q.fold(T, b, [a]);
  q.touch(T, b);
  q.setState(T, b, "stopping", "stop");
  q.setState(T, b, "cancelled");
  const agent = (await roundGet(as(h, "usr_dana"), { threadId: T, messageIds: ["msg_1"] })).rounds[0]?.agents[0];
  assert.deepEqual([agent?.state, agent?.deliveredAt, agent?.seenAt, agent?.pickedAt], ["stopped", 1, 7, 7]);
});

test("a message that is tried again was delivered when it first came, not when it was tried again", async () => {
  const h = harness();
  ensure(h.ctx.db);
  put(h, 1, "msg_r", "agt_dex", "done");
  put(h, 2, "msg_r", "agt_dex", "running");
  h.ctx.db.run("UPDATE engine_thread_queue SET enqueued_at = 500 WHERE thread_id = ? AND qseq = 1", T);
  h.ctx.db.run("UPDATE engine_thread_queue SET enqueued_at = 900 WHERE thread_id = ? AND qseq = 2", T);
  const r = await roundGet(as(h, "usr_dana"), { threadId: T, messageIds: ["msg_r"] });
  assert.equal(r.rounds[0]?.agents[0]?.state, "working");
  assert.equal(r.rounds[0]?.agents[0]?.deliveredAt, 500);
});
