// The turn worker's system capabilities and the turn reads (engine.turn.*, engine.turns.list, lease, queue, health), on a real SQLite.
// Outputs are checked against the frozen contract and every event against its frozen schema.
import test from "node:test";
import assert from "node:assert/strict";
import { extraHandlers } from "../handlers/extra/index.ts";
import { assertEventsConform, codeOf, contractErrors, asServer, harness } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";
import type { EngineCtx } from "../projections.ts";
import { UNSHOWN } from "../../../lib/engine-said.ts";

const T = "thr_intake";
const A = "agt_intake";
const H = extraHandlers;

/** The harness ctx with extra scripted capabilities (settings.get answers; the rest falls through to the harness). */
function withRoutes(h: Harness, routes: Record<string, (input: unknown) => unknown>): EngineCtx {
  return {
    ...h.ctx,
    call: async (cap: string, input: unknown) => (routes[cap] ? routes[cap](input) : h.ctx.call(cap, input)),
  };
}

async function startTurn(h: Harness, ctx: EngineCtx = h.ctx) {
  const { qseq } = H["engine.turn.enqueue"](asServer(ctx), {
    threadId: T,
    agentId: A,
    kind: "message",
    messageId: "msg_one",
    from: "usr_dana",
  });
  const { turn } = H["engine.turn.start"](asServer(ctx), {
    threadId: T,
    agentId: A,
    qseq,
    placement: "host",
    accountRef: "#Dana_Anthropic",
    engine: "anthropic",
    model: "claude-sonnet-5-5",
  });
  return { qseq, turn };
}

test("enqueue queues once per message, then start, append, wait and finish run a turn end to end", async () => {
  const h = harness();
  const ctx = withRoutes(h, { "settings.get": () => ({ row: { value: { percent: 100, labels: [] } } }) });
  const first = H["engine.turn.enqueue"](asServer(ctx), {
    threadId: T,
    agentId: A,
    kind: "message",
    messageId: "msg_one",
    from: "usr_dana",
  });
  assert.deepEqual(first, { qseq: 1 });
  assert.deepEqual(
    H["engine.turn.enqueue"](asServer(ctx), { threadId: T, agentId: A, kind: "message", messageId: "msg_one", from: "usr_dana" }),
    { qseq: 1 },
    "a repeated call returns the same row",
  );
  assert.equal(h.named("turn.queued").length, 1);
  assert.equal(H["engine.turn.enqueue"](asServer(ctx), { threadId: T, agentId: A, kind: "interrupt", from: "usr_dana" }).qseq, 2);
  assert.equal(
    h.rows("SELECT priority FROM engine_thread_queue WHERE qseq = 2")[0]?.["priority"],
    10,
    "an interrupt goes first",
  );

  const { turn } = H["engine.turn.start"](asServer(ctx), {
    threadId: T,
    agentId: A,
    qseq: 1,
    placement: "host",
    accountRef: "#Dana_Anthropic",
    engine: "anthropic",
    model: "claude-sonnet-5-5",
  });
  assert.equal(turn.state, "running");
  assert.deepEqual(contractErrors("engine.turn.start", "out", { turn }), []);
  assert.deepEqual(
    H["engine.turn.start"](asServer(ctx), {
      threadId: T,
      agentId: A,
      qseq: 1,
      placement: "host",
      engine: "anthropic",
      model: "x",
    }).turn.turnId,
    turn.turnId,
    "start is natural-idempotent",
  );
  assert.equal(h.named("turn.started").length, 1);

  assert.deepEqual(H["engine.turn.append"](asServer(ctx), { turnId: turn.turnId, kind: "text", data: { text: "Looking." } }), {
    idx: 0,
  });
  h.advance(40);
  assert.deepEqual(
    H["engine.turn.append"](asServer(ctx), { turnId: turn.turnId, kind: "tool_call", data: { name: "records_get" } }),
    { idx: 1 },
  );
  assert.equal(h.named("turn.block").length, 2);

  assert.deepEqual(H["engine.turn.wait"](asServer(ctx), { turnId: turn.turnId, taskId: "tsk_gate1" }), { ok: true });
  assert.equal(h.named("turn.waiting")[0]?.payload["taskId"], "tsk_gate1");
  assert.throws(
    () => H["engine.turn.wait"](asServer(ctx), { turnId: turn.turnId }),
    (e) => codeOf(e) === "validation.bad_input",
  );

  h.advance(500);
  const done = await H["engine.turn.finish"](asServer(ctx), {
    turnId: turn.turnId,
    outcome: "completed",
    tokensIn: 120,
    tokensOut: 30,
    costMicros: 900,
  });
  assert.equal(done.turn.state, "completed");
  assert.deepEqual([done.turn.tokensIn, done.turn.tokensOut, done.turn.costMicros], [120, 30, 900]);
  assert.deepEqual(contractErrors("engine.turn.finish", "out", done), []);
  assert.equal(h.named("turn.completed").length, 1);
  assert.equal(h.named("agent.task_finished").length, 0, "a short turn is not a long task");
  assert.equal(h.rows("SELECT state FROM engine_thread_queue WHERE qseq = 1")[0]?.["state"], "done");
  assert.equal(h.rows("SELECT * FROM engine_review").length, 1, "sampling at 100 percent puts it in review");
  assert.equal(
    (await H["engine.turn.finish"](asServer(ctx), { turnId: turn.turnId, outcome: "completed" })).turn.state,
    "completed",
    "finishing twice with the same outcome is the same answer",
  );
  await assert.rejects(
    H["engine.turn.finish"](asServer(ctx), { turnId: turn.turnId, outcome: "failed" }),
    (e) => codeOf(e) === "validation.precondition_failed",
  );
  assert.throws(
    () => H["engine.turn.append"](asServer(ctx), { turnId: turn.turnId, kind: "text", data: "late" }),
    (e) => codeOf(e) === "validation.precondition_failed",
  );
  assert.deepEqual(assertEventsConform(h), []);
});

test("a long turn raises agent.task_finished and finish releases the lease it held", async () => {
  const h = harness();
  assert.equal(
    H["engine.lease.acquire"](h.server, { threadId: T, holder: "host:spc_enginetest", kind: "turn" }).acquired,
    true,
  );
  const { turn } = await startTurn(h);
  assert.equal(h.rows("SELECT turn_id FROM engine_thread_lease")[0]?.["turn_id"], turn.turnId);
  h.advance(61_000);
  await H["engine.turn.finish"](h.server, { turnId: turn.turnId, outcome: "completed" });
  assert.equal(h.named("agent.task_finished")[0]?.payload["durationMs"], 61_000);
  assert.equal(h.rows("SELECT * FROM engine_thread_lease").length, 0);
  assert.deepEqual(assertEventsConform(h), []);
});

test("a sign-in failure fails the turn, opens an Unblock task and raises agent.blocked; a plain failure does neither", async () => {
  const h = harness();
  const { turn } = await startTurn(h);
  const error = {
    code: "provider.auth_failed",
    message: "Sign in again.",
    next: [{ kind: "reconnect", label: "Sign in again" }],
    traceId: "0123456789abcdef0123456789abcdef",
  };
  const out = await H["engine.turn.finish"](h.server, { turnId: turn.turnId, outcome: "failed", error });
  assert.equal(out.turn.state, "failed");
  assert.deepEqual(out.turn.error, { ...error, message: UNSHOWN }, "words under a provider's code are not saved");
  assert.deepEqual(contractErrors("engine.turn.finish", "out", out), []);
  assert.equal(h.named("turn.failed")[0]?.payload["code"], "provider.auth_failed");
  assert.equal(h.named("agent.blocked")[0]?.payload["taskId"], "tsk_card1");
  // the card says who is stuck by name, and is marked as a warning, so Needs you gives it one button that leads to the chat
  const card = h.calls("tasks.create")[0]?.input as { title: string; summary: string; notes: Record<string, string> };
  assert.deepEqual([card.title, card.summary, card.notes], ["An agent is stuck", "Your AI account needs you to sign in again.", { warning: "stuck" }]);
  assert.deepEqual(assertEventsConform(h), []);

  const h2 = harness();
  const { turn: t2 } = await startTurn(h2);
  await H["engine.turn.finish"](h2.server, {
    turnId: t2.turnId,
    outcome: "failed",
    error: { ...error, code: "provider.unavailable" },
  });
  assert.equal(h2.named("agent.blocked").length, 0);
});

test("cancel ends the turn and its queue row; fallback records the model or key the turn ended on", async () => {
  const h = harness();
  const { turn, qseq } = await startTurn(h);
  assert.deepEqual(H["engine.turn.fallback"](h.server, { turnId: turn.turnId, kind: "switch_model", to: "gpt-5" }), {
    ok: true,
  });
  assert.deepEqual(H["engine.turn.fallback"](h.server, { turnId: turn.turnId, kind: "backup_key", to: "#Team_Key" }), {
    ok: true,
  });
  assert.equal(h.named("turn.fallback_used").length, 2);
  const out = await H["engine.turn.finish"](h.server, { turnId: turn.turnId, outcome: "cancelled" });
  assert.equal(out.turn.state, "cancelled");
  assert.equal(out.turn.model, "gpt-5");
  assert.equal(out.turn.accountRef, "#Team_Key");
  assert.equal(h.rows("SELECT state FROM engine_thread_queue WHERE qseq = ?", qseq)[0]?.["state"], "cancelled");
  assert.equal(h.named("turn.cancelled")[0]?.payload["by"], "usr_dana");
  assert.deepEqual(assertEventsConform(h), []);
});

test("turn.get shows steps with durations, the machine, the key and the denials; turns.list pages newest first and filters by state", async () => {
  const h = harness({ threads: [{ threadId: T, agents: [] }] });
  const { turn } = await startTurn(h);
  h.advance(100);
  H["engine.turn.append"](h.server, { turnId: turn.turnId, kind: "tool_call", data: { name: "mail_send" } });
  h.advance(250);
  H["engine.turn.append"](h.server, {
    turnId: turn.turnId,
    kind: "tool_result",
    data: { denied: true, cap: "mail.send", reason: "Held for approval" },
  });
  H["engine.turn.fallback"](h.server, { turnId: turn.turnId, kind: "switch_model", to: "gpt-5" });
  const got = await H["engine.turn.get"](h.ctx, { turnId: turn.turnId });
  assert.deepEqual(contractErrors("engine.turn.get", "out", got), []);
  assert.deepEqual(
    got.what.steps.map((s) => [s.kind, s.title, s.durationMs, s.ok]),
    [
      ["tool_call", "mail_send", 100, true],
      ["tool_result", "tool_result", 250, false],
    ],
  );
  assert.deepEqual(got.what.denials, [{ cap: "mail.send", reason: "Held for approval" }]);
  assert.equal(got.what.machine, "host");
  assert.equal(got.what.keyUsed, "#Dana_Anthropic");
  assert.equal(got.what.fallbacks[0]?.to, "gpt-5");
  await assert.rejects(
    () => H["engine.turn.get"](h.ctx, { turnId: "trn_nope" }),
    (e) => codeOf(e) === "validation.not_found",
  );

  await H["engine.turn.finish"](h.server, { turnId: turn.turnId, outcome: "completed" });
  h.advance(10);
  H["engine.turn.enqueue"](h.server, { threadId: T, agentId: A, kind: "message", messageId: "msg_two", from: "usr_dana" });
  H["engine.turn.start"](h.server, {
    threadId: T,
    agentId: A,
    qseq: 2,
    placement: "device",
    engine: "claude_code",
    model: "claude-sonnet-5-5",
  });
  const all = await H["engine.turns.list"](h.ctx, { threadId: T });
  assert.deepEqual(contractErrors("engine.turns.list", "out", all), []);
  assert.deepEqual(
    all.turns.map((t) => t.state),
    ["running", "completed"],
    "newest first",
  );
  assert.deepEqual((await H["engine.turns.list"](h.ctx, { threadId: T, state: ["completed"] })).turns.length, 1);
  const p1 = await H["engine.turns.list"](h.ctx, { threadId: T, limit: 1 });
  assert.equal(p1.next, "1");
  assert.equal(
    (await H["engine.turns.list"](h.ctx, { threadId: T, limit: 1, cursor: p1.next ?? "" })).turns[0]?.state,
    "completed",
  );
});

test("retry queues a failed turn again on another model, once; a policy-blocked model or a paused Space refuses", async () => {
  const h = harness({ threads: [{ threadId: T, agents: [] }] });
  const { turn } = await startTurn(h);
  await assert.rejects(
    H["engine.turn.retry"](h.ctx, { turnId: turn.turnId }),
    (e) => codeOf(e) === "validation.precondition_failed",
  );
  await H["engine.turn.finish"](h.server, {
    turnId: turn.turnId,
    outcome: "failed",
    error: { code: "provider.unavailable", message: "Down", next: [], traceId: "0123456789abcdef0123456789abcdef" },
  });

  const retried = await H["engine.turn.retry"](h.ctx, {
    turnId: turn.turnId,
    model: "gpt-5",
    accountRef: "#Team_OpenAI",
  });
  assert.equal(retried.turn.state, "queued");
  assert.equal(retried.turn.model, "gpt-5");
  assert.deepEqual(contractErrors("engine.turn.retry", "out", retried), []);
  assert.equal(
    (await H["engine.turn.retry"](h.ctx, { turnId: turn.turnId })).turn.turnId,
    retried.turn.turnId,
    "a second click is the same retry",
  );
  assert.equal(h.named("turn.queued").length, 2);

  const started = H["engine.turn.start"](h.server, {
    threadId: T,
    agentId: A,
    qseq: 2,
    placement: "host",
    accountRef: "#Team_OpenAI",
    engine: "openai",
    model: "gpt-5",
  });
  assert.equal(started.turn.turnId, retried.turn.turnId, "starting the queued row promotes the retry's own turn");
  assert.equal(started.turn.state, "running");

  await H["engine.turn.finish"](h.server, {
    turnId: started.turn.turnId,
    outcome: "failed",
    error: { code: "provider.unavailable", message: "Down", next: [], traceId: "0123456789abcdef0123456789abcdef" },
  });
  await H["engine.policy.set"](h.ctx, { allowedModels: ["claude-sonnet-5-5"] });
  await assert.rejects(
    H["engine.turn.retry"](h.ctx, { turnId: turn.turnId, model: "gpt-5" }),
    (e) => codeOf(e) === "permission.provider_label",
  );
  h.ctx.db.run(
    "INSERT OR REPLACE INTO engine_spend_state (id, paused, paused_by, reason, at) VALUES ('space', 1, 'usr_dana', NULL, 0)",
  );
  await assert.rejects(
    H["engine.turn.retry"](h.ctx, { turnId: started.turn.turnId }),
    (e) => codeOf(e) === "permission.limit",
  );
  assert.deepEqual(assertEventsConform(h), []);
});

test("the lease is compare-and-set: a live holder keeps it, a heartbeat extends it, a release frees it", () => {
  const h = harness();
  const a = H["engine.lease.acquire"](h.server, { threadId: T, holder: "host:a", kind: "turn" });
  assert.equal(a.acquired, true);
  assert.deepEqual(contractErrors("engine.lease.acquire", "out", a), []);
  const b = H["engine.lease.acquire"](h.server, { threadId: T, holder: "device:b", kind: "turn" });
  assert.deepEqual(b, { acquired: false, expiresAt: a.expiresAt }, "the other holder is told when to try again");
  h.advance(5_000);
  assert.equal(H["engine.lease.heartbeat"](h.server, { threadId: T, holder: "host:a" }).expiresAt, a.expiresAt + 5_000);
  assert.throws(
    () => H["engine.lease.heartbeat"](h.server, { threadId: T, holder: "device:b" }),
    (e) => codeOf(e) === "validation.precondition_failed",
  );
  assert.deepEqual(H["engine.lease.release"](h.server, { threadId: T, holder: "device:b" }), { ok: true });
  assert.equal(
    H["engine.lease.acquire"](h.server, { threadId: T, holder: "device:b", kind: "wait" }).acquired,
    false,
    "a non-holder cannot release it",
  );
  H["engine.lease.release"](h.server, { threadId: T, holder: "host:a" });
  assert.equal(H["engine.lease.acquire"](h.server, { threadId: T, holder: "device:b", kind: "wait" }).acquired, true);
  h.advance(25_000);
  assert.equal(
    H["engine.lease.acquire"](h.server, { threadId: T, holder: "host:a", kind: "turn" }).acquired,
    true,
    "an expired lease is taken",
  );
});

test("queue.list shows waiting and running rows by priority; queue.peek returns steering messages oldest first", async () => {
  const h = harness({ threads: [{ threadId: T, agents: [] }] });
  H["engine.turn.enqueue"](h.server, { threadId: T, agentId: A, kind: "message", messageId: "msg_a", from: "usr_dana" });
  H["engine.turn.enqueue"](h.server, { threadId: T, agentId: A, kind: "interrupt", messageId: "msg_b", from: "usr_dana" });
  H["engine.turn.enqueue"](h.server, { threadId: T, agentId: A, kind: "wake", from: "usr_dana" });
  const list = await H["engine.queue.list"](h.ctx, { threadId: T });
  assert.deepEqual(contractErrors("engine.queue.list", "out", list), []);
  assert.deepEqual(
    list.items.map((i) => [i.qseq, i.kind, i.priority]),
    [
      [2, "interrupt", 10],
      [1, "message", 0],
      [3, "wake", 0],
    ],
  );
  assert.deepEqual(
    await H["engine.queue.peek"](h.ctx, { threadId: T }),
    { messages: [] },
    "nothing was sent as steering",
  );
  h.ctx.db.run("UPDATE engine_thread_queue SET steer = 1 WHERE qseq IN (1)");
  assert.deepEqual(await H["engine.queue.peek"](h.ctx, { threadId: T }), { messages: ["msg_a"] });
});

test("health is healthy with an empty queue, degraded when a turn waits a minute or a running turn lost its worker, down after five", () => {
  const h = harness();
  assert.deepEqual(H["engine.health"](h.ctx, {}), { state: "healthy", oldestQueuedMs: 0 });
  H["engine.turn.enqueue"](h.server, { threadId: T, agentId: A, kind: "message", messageId: "msg_a", from: "usr_dana" });
  h.advance(30_000);
  assert.equal(H["engine.health"](h.ctx, {}).state, "healthy");
  h.advance(31_000);
  const slow = H["engine.health"](h.ctx, {});
  assert.equal(slow.state, "degraded");
  assert.equal(slow.oldestQueuedMs, 61_000);
  assert.deepEqual(contractErrors("engine.health", "out", slow), []);
  h.advance(300_000);
  assert.equal(H["engine.health"](h.ctx, {}).state, "down");

  const h2 = harness();
  H["engine.turn.enqueue"](h2.server, { threadId: T, agentId: A, kind: "message", from: "usr_dana" });
  h2.ctx.db.run("UPDATE engine_thread_queue SET state = 'running'");
  assert.match(H["engine.health"](h2.ctx, {}).detail ?? "", /no worker/);
});

test("a turn that was stopped (for an update, or by a person) can be run again with Continue: same message, same agent, one queued turn however often it is pressed", async () => {
  const h = harness({ threads: [{ threadId: T, agents: [] }] });
  const { turn } = await startTurn(h);
  await H["engine.turn.finish"](h.server, { turnId: turn.turnId, outcome: "cancelled" });
  const again = await H["engine.turn.retry"](h.ctx, { turnId: turn.turnId });
  assert.equal(again.turn.state, "queued");
  assert.equal(again.turn.agentId, turn.agentId);
  assert.equal(
    (await H["engine.turn.retry"](h.ctx, { turnId: turn.turnId })).turn.turnId,
    again.turn.turnId,
    "pressed twice: the same retry",
  );
  await assert.rejects(
    H["engine.turn.retry"](h.ctx, { turnId: again.turn.turnId }),
    (e) => codeOf(e) === "validation.precondition_failed",
    "a turn that is queued is not retried",
  );
});

test("a failed turn is tried again only by somebody who may write in the chat: for an outsider and for a reader it does not exist, and nothing is queued", async () => {
  const h = harness({ threads: [{ threadId: T, agents: [] }] });
  const { turn } = await startTurn(h);
  await H["engine.turn.finish"](h.server, { turnId: turn.turnId, outcome: "cancelled" });
  const eve = { kind: "person", id: "usr_eve" } as const;
  // the private chat does not know this person, though the access rules let everybody in the Space pass
  const outsider = harness({ raw: h.raw, principal: eve }).ctx;
  // this person may open the chat, but not write in it
  const reader = {
    ...harness({ raw: h.raw, principal: eve, threads: [{ threadId: T, agents: [] }] }).ctx,
    authorize: (a: { level?: string }) => ({ effect: a.level === "view" ? "allow" : "deny" }),
  } as unknown as typeof h.ctx;
  for (const [who, ctx] of [["an outsider", outsider], ["a reader", reader]] as const)
    await assert.rejects(
      async () => H["engine.turn.retry"](ctx, { turnId: turn.turnId }),
      (e) => codeOf(e) === "validation.not_found",
      who,
    );
  assert.equal(h.ctx.db.all("SELECT turn_id FROM engine_turns WHERE retry_of = ?", turn.turnId).length, 0);
  assert.equal((await H["engine.turn.retry"](h.ctx, { turnId: turn.turnId })).turn.state, "queued", "somebody who writes there can");
});

test("a try again that went through is not run a second time from the old failure, and one that failed again is tried from where it stands", async () => {
  const h = harness({ threads: [{ threadId: T, agents: [] }] });
  const down = { code: "provider.unavailable", message: "Down", next: [], traceId: "0123456789abcdef0123456789abcdef" };
  const { turn } = await startTurn(h);
  await H["engine.turn.finish"](h.server, { turnId: turn.turnId, outcome: "failed", error: down });
  const run = async (of: string) => (await H["engine.turn.retry"](h.ctx, { turnId: of })).turn;
  const finish = async (qseq: number, outcome: "failed" | "completed") => {
    const s = H["engine.turn.start"](h.server, { threadId: T, agentId: A, qseq, placement: "host", accountRef: "#Dana_Claude", engine: "anthropic", model: "claude-sonnet-5-5" });
    await H["engine.turn.finish"](h.server, { turnId: s.turn.turnId, outcome, ...(outcome === "failed" ? { error: down } : {}) });
  };
  const second = await run(turn.turnId);
  await finish(2, "failed");
  const third = await run(turn.turnId);
  assert.notEqual(third.turnId, second.turnId);
  await finish(3, "completed");
  assert.equal((await run(turn.turnId)).turnId, third.turnId, "the old card again: the work is done");
  assert.equal((await run(second.turnId)).turnId, third.turnId);
  assert.equal(h.named("turn.queued").length, 3);
});

test("a retry the chat threw away before it began can be tried again", async () => {
  const h = harness({ threads: [{ threadId: T, agents: [] }] });
  const { turn } = await startTurn(h);
  await H["engine.turn.finish"](h.server, {
    turnId: turn.turnId,
    outcome: "failed",
    error: { code: "provider.unavailable", message: "Down", next: [], traceId: "0123456789abcdef0123456789abcdef" },
  });
  const first = await H["engine.turn.retry"](h.ctx, { turnId: turn.turnId });
  h.ctx.db.run("UPDATE engine_thread_queue SET state = 'cancelled' WHERE thread_id = ? AND qseq = 2", T);
  h.advance(10);
  const second = await H["engine.turn.retry"](h.ctx, { turnId: turn.turnId });
  assert.notEqual(second.turn.turnId, first.turn.turnId);
  assert.equal(second.turn.state, "queued");
});
