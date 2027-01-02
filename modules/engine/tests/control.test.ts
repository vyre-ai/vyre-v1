// engine control (spec 4.14, 4.17): interrupt, stop, stop_all, set_mode, set_model, switch, and a tool call held at the Gate.
// Real SQLite behind ctx.db, fake provider behind the turn engine. Every event a handler emits is checked against the frozen event schema.
import test from "node:test";
import assert from "node:assert/strict";
import { createEngineRuntime, handlers } from "../impl.ts";
import { forgetPicks, interrupt, picksOf, setMode, setModel, stop, stopAll, switchEngine } from "../handlers/control.ts";
import { modelsList } from "../handlers/extra/models.ts";
import { bindEngine, mintEngineId, sqlMessages } from "../projections.ts";
import { assertEventsConform, codeOf, contractErrors, harness } from "../fixtures/harness.ts";
import { scriptedProvider } from "../../../agent/src/turn-engine/scripted-session.ts";
import { toolRunnerFrom } from "../../../agent/src/turn-engine/tools.ts";
import { gate, until } from "../../../agent/src/turn-engine/harness.ts";
import type { DriverEvent, EngineAgent } from "../../../agent/src/turn-engine/types.ts";

const THREAD = "thr_intake";
const DANA = { kind: "person" as const, id: "usr_dana" };
const NO_BEAT = (): (() => void) => () => {};
const agents = (): EngineAgent[] => [
  { id: "agt_intake", mode: "lead", model: "claude-sonnet-5-5" },
  { id: "agt_docs", mode: "listen" },
  { id: "agt_billing", mode: "listen" },
];
const THREAD_SPEC = {
  threadId: THREAD,
  kind: "chat",
  starter: "usr_dana",
  agents: [
    { agentId: "agt_intake", mode: "lead" as const, model: "claude-sonnet-5-5" },
    { agentId: "agt_docs", mode: "listen" as const },
    { agentId: "agt_billing", mode: "listen" as const },
  ],
};
const done: DriverEvent[] = [
  { type: "text", text: "Done." },
  { type: "usage", inputTokens: 10, outputTokens: 2 },
  { type: "done" },
];

// ---- a held tool call parks the turn

for (const mode of ["ask", "allow", "auto"] as const) {
  test(`a mode alone cannot loosen a Gate hold: in ${mode} mode the held call parks the turn and nothing runs after it`, async () => {
    const h = harness();
    // The Gate is decided inside invoke: with no grant from the person's own message it answers held in every mode.
    const held = toolRunnerFrom(async () => ({
      kind: "held",
      result: { ok: false, content: { held: true, taskId: "tsk_gate1", mode } },
      taskId: "tsk_gate1",
      runId: "run_send1",
    }));
    const p = scriptedProvider({
      script: (input) =>
        input.resumed
          ? [{ type: "text", text: input.resumed.approved ? "Sent." : "Not sent." }, { type: "done" }]
          : [
              { type: "text", text: "Sending." },
              { type: "tool_call", id: "call_1", name: "mail_send", input: { to: "pat@acme.test" } },
              { type: "text", text: "Sent." },
              { type: "done" },
            ],
    });
    const engine = h.runtime({ openSession: p.openSession, callTool: held, schedule: NO_BEAT });
    engine.openThread({ id: THREAD, kind: "chat", starter: "usr_dana", agents: agents() });
    engine.receive({ threadId: THREAD, author: DANA, body: "send it" });
    await engine.idle(THREAD);

    const waits = engine
      .events(THREAD)
      .flatMap((e) => (e.type === "turn.waiting" && e.reason === "approval" ? [e] : []));
    assert.equal(waits.length, 1, mode);
    assert.equal(waits[0]?.taskId, "tsk_gate1");
    assert.equal(waits[0]?.runId, "run_send1");
    assert.equal(p.sessions[0]?.toolResults.length, 0, "the model never gets a result for a held call");
    assert.equal(engine.turns(THREAD)[0]?.state, "waiting");
    assert.equal(
      engine.events(THREAD).filter((e) => e.type === "turn.completed").length,
      0,
      "the turn did not complete past the hold",
    );
    assert.equal(
      engine.messages(THREAD).filter((m) => m.author.kind === "agent").length,
      0,
      "no reply was posted past the hold",
    );
    assert.deepEqual(
      engine.waiting(THREAD).map((w) => w.taskId),
      ["tsk_gate1"],
    );
    assert.equal(h.rows("SELECT task_id, call_id, tool_name FROM engine_waits").length, 1);

    // Denied: the wake runs on the same account and the model is told no.
    assert.notEqual(engine.resume("tsk_gate1", { approved: false }), null);
    assert.equal(engine.resume("tsk_gate1", { approved: false }), null, "a second answer is ignored");
    await engine.idle(THREAD);
    const wake = p.sessions[1]?.inputs[0];
    assert.equal(wake?.resumed?.approved, false);
    assert.equal(wake?.resumed?.callId, "call_1");
    assert.equal(wake?.resumed?.result.ok, false);
    assert.equal(wake?.asker, "usr_dana");
    assert.equal(engine.turns(THREAD)[1]?.state, "completed");
    assert.equal(engine.waiting(THREAD).length, 0);
    assert.equal(h.rows("SELECT task_id FROM engine_waits").length, 0, "the wait row is gone once the wake started");
  });
}

test("an approved hold continues the turn with the tool's own result", async () => {
  const h = harness();
  const held = toolRunnerFrom(async () => ({
    kind: "held",
    result: { ok: false, content: { held: true } },
    taskId: "tsk_gate2",
  }));
  const p = scriptedProvider({
    script: (input) =>
      input.resumed
        ? [{ type: "text", text: "Sent." }, { type: "done" }]
        : [{ type: "tool_call", id: "call_9", name: "mail_send", input: {} }, { type: "done" }],
  });
  const engine = h.runtime({ openSession: p.openSession, callTool: held, schedule: NO_BEAT });
  engine.openThread({ id: THREAD, kind: "chat", starter: "usr_dana", agents: agents() });
  engine.receive({ threadId: THREAD, author: DANA, body: "go" });
  await engine.idle(THREAD);
  engine.resume("tsk_gate2", { approved: true, result: { ok: true, content: { data: { sent: true } } } });
  await engine.idle(THREAD);
  assert.deepEqual(p.sessions[1]?.inputs[0]?.resumed?.result, { ok: true, content: { data: { sent: true } } });
  assert.equal(p.sessions[1]?.inputs[0]?.resumed?.toolName, "mail_send");
  assert.equal(engine.turns(THREAD)[1]?.state, "completed");
  assert.equal(
    engine
      .messages(THREAD)
      .filter((m) => m.author.kind === "agent")
      .at(-1)?.body,
    "Sent.",
  );
});

// ---- stop and stop_all

test("stop_all stops every turn: the running one, everything queued, and the thread takes the next message", async () => {
  const h = harness({ threads: [THREAD_SPEC] });
  const hold = gate();
  let holding = true;
  const p = scriptedProvider({
    script: done,
    beforeEvent: async (i) => {
      if (i === 0 && holding) await hold.wait;
    },
  });
  const engine = h.runtime({ openSession: p.openSession, schedule: NO_BEAT });
  engine.openThread({ id: THREAD, kind: "chat", starter: "usr_dana", agents: agents() });
  engine.receive({ threadId: THREAD, author: DANA, body: "start" });
  engine.receive({ threadId: THREAD, author: DANA, mentions: [{ kind: "agent", id: "agt_docs" }], body: "docs too" });
  engine.receive({
    threadId: THREAD,
    author: DANA,
    mentions: [{ kind: "agent", id: "agt_billing" }],
    body: "and billing",
  });
  await until(() => engine.turns(THREAD).some((t) => t.state === "running"));
  const running = engine.turns(THREAD).find((t) => t.state === "running");

  const out = await stopAll(h.ctx, { threadId: THREAD });
  holding = false;
  await engine.idle(THREAD);

  // 14 Nov 2026 (ARCH 6.2: one turn per agent per thread): the three messages went to three different agents, so all three turns were running together and the stop ends all three
  assert.equal(out.stopped, 3, "three agents asked, three turns running, all stopped");
  assert.deepEqual(contractErrors("engine.stop_all", "out", out), []);
  assert.deepEqual(
    engine.turns(THREAD).map((t) => t.state),
    ["cancelled", "cancelled", "cancelled"],
    "every turn that ran was stopped and none started afterwards",
  );
  assert.deepEqual(
    engine.queue(THREAD).map((q) => q.state),
    ["cancelled", "cancelled", "cancelled"],
  );
  assert.equal(h.named("turn.cancelled").length, 3, "each stopped turn says so once");
  assert.ok(h.named("turn.cancelled").some((e) => e.payload["turnId"] === running?.id));
  assert.ok(h.named("turn.cancelled").every((e) => e.payload["by"] === "usr_dana"));
  assert.deepEqual(assertEventsConform(h), []);

  engine.receive({ threadId: THREAD, author: DANA, body: "are you there" });
  await engine.idle(THREAD);
  assert.equal(
    engine.turns(THREAD).at(-1)?.state,
    "completed",
    "a stopped thread accepts the next message as a fresh turn",
  );
});

test("stop_all also releases a turn parked on a held tool call", async () => {
  const h = harness();
  const held = toolRunnerFrom(async () => ({ kind: "held", result: { ok: false, content: {} }, taskId: "tsk_gate3" }));
  const p = scriptedProvider({
    script: [{ type: "tool_call", id: "call_2", name: "mail_send", input: {} }, { type: "done" }],
  });
  const engine = h.runtime({ openSession: p.openSession, callTool: held, schedule: NO_BEAT });
  engine.openThread({ id: THREAD, kind: "chat", starter: "usr_dana", agents: agents() });
  engine.receive({ threadId: THREAD, author: DANA, body: "go" });
  await engine.idle(THREAD);
  const parked = engine.turns(THREAD)[0];
  assert.equal(parked?.state, "waiting");

  const out = await stopAll(h.ctx, { threadId: THREAD });
  assert.equal(out.stopped, 1);
  assert.equal(engine.turns(THREAD)[0]?.state, "cancelled");
  assert.equal(engine.waiting(THREAD).length, 0);
  assert.equal(engine.resume("tsk_gate3", { approved: true }), null, "the approval of a stopped turn starts nothing");
  assert.equal(h.named("turn.cancelled")[0]?.payload["turnId"], parked?.id);
  assert.deepEqual(assertEventsConform(h), []);
});

test("stop with an agent stops that agent only: its running turn and its queued turns", async () => {
  const h = harness();
  const hold = gate();
  const p = scriptedProvider({
    script: done,
    beforeEvent: async (i, _ev, spec) => {
      if (i === 0 && spec.agent.id === "agt_docs") await hold.wait;
    },
  });
  const engine = h.runtime({ openSession: p.openSession, schedule: NO_BEAT });
  engine.openThread({ id: THREAD, kind: "chat", starter: "usr_dana", agents: agents() });
  engine.receive({ threadId: THREAD, author: DANA, mentions: [{ kind: "agent", id: "agt_docs" }], body: "docs first" });
  engine.receive({ threadId: THREAD, author: DANA, mentions: [{ kind: "agent", id: "agt_docs" }], body: "docs again" });
  engine.receive({ threadId: THREAD, author: DANA, mentions: [{ kind: "agent", id: "agt_billing" }], body: "billing" });
  await until(() => engine.turns(THREAD).some((t) => t.state === "running"));

  const other = await stop(h.ctx, { threadId: THREAD, agentId: "agt_intake" });
  assert.equal(other.stopped, 0, "the agent that is not working has nothing to stop");

  const out = await stop(h.ctx, { threadId: THREAD, agentId: "agt_docs" });
  assert.equal(out.stopped, 2, "its running turn and the one queued behind it");
  await engine.idle(THREAD);
  const states = engine.turns(THREAD).map((t) => `${t.agentId}:${t.state}`);
  // Billing was called by name, so its answer is the answer: the lead adds no turn.
  assert.deepEqual(states, ["agt_docs:cancelled", "agt_billing:completed"]);
  assert.deepEqual(contractErrors("engine.stop", "out", out), []);
  assert.deepEqual(assertEventsConform(h), []);
});

// ---- interrupt

test("interrupt cancels the running turn and runs the stored message first", async () => {
  const h = harness();
  const hold = gate();
  let first = true;
  const p = scriptedProvider({
    script: done,
    beforeEvent: async (i) => {
      if (i === 0 && first) {
        first = false;
        await hold.wait;
      }
    },
  });
  const engine = h.runtime({ openSession: p.openSession, schedule: NO_BEAT });
  engine.openThread({ id: THREAD, kind: "chat", starter: "usr_dana", agents: agents() });
  engine.receive({ threadId: THREAD, author: DANA, body: "draft the whole letter" });
  engine.receive({
    threadId: THREAD,
    author: DANA,
    mentions: [{ kind: "agent", id: "agt_docs" }],
    body: "docs, check the template",
  });
  await until(() => engine.turns(THREAD).some((t) => t.state === "running"));
  const running = engine.turns(THREAD).find((t) => t.state === "running");

  // The chat module stored the message; interrupt makes it the next turn.
  const stored = sqlMessages(h.db).append({
    id: mintEngineId("m"),
    threadId: THREAD,
    author: DANA,
    mentions: [],
    depth: 0,
    body: "stop, use the new plan",
  });
  const out = await interrupt(h.ctx, { threadId: THREAD, messageId: stored.id });
  await engine.idle(THREAD);

  assert.deepEqual(out, { queued: true });
  assert.deepEqual(contractErrors("engine.interrupt", "out", out), []);
  const turns = engine.turns(THREAD);
  assert.equal(turns[0]?.id, running?.id);
  assert.equal(turns[0]?.state, "cancelled");
  // 14 Nov 2026 (ARCH 6.2: one turn per agent per thread): the docs turn is a different agent's, so it ran at once instead of waiting; the interrupt still runs ahead of anything of its own agent still queued
  const interruptTurn = turns.find((t) => t.kind === "interrupt");
  assert.equal(interruptTurn?.state, "completed");
  assert.ok(
    p.sessions.some((s) => s.inputs[0]?.trigger?.body === "stop, use the new plan"),
    "the stored message is what the interrupt turn answered",
  );
  assert.equal(h.named("turn.cancelled")[0]?.payload["turnId"], running?.id);
  assert.equal(h.named("turn.queued")[0]?.payload["kind"], "interrupt");
  assert.deepEqual(assertEventsConform(h), []);
});

test("interrupt without a message only cancels; an unknown message is validation.not_found", async () => {
  const h = harness();
  const hold = gate();
  const p = scriptedProvider({
    script: done,
    beforeEvent: async (i) => {
      if (i === 0) await hold.wait;
    },
  });
  const engine = h.runtime({ openSession: p.openSession, schedule: NO_BEAT });
  engine.openThread({ id: THREAD, kind: "chat", starter: "usr_dana", agents: agents() });
  engine.receive({ threadId: THREAD, author: DANA, body: "start" });
  await until(() => engine.turns(THREAD).some((t) => t.state === "running"));
  const out = await interrupt(h.ctx, { threadId: THREAD });
  await engine.idle(THREAD);
  assert.deepEqual(out, { queued: false });
  assert.equal(engine.turns(THREAD)[0]?.state, "cancelled");
  await assert.rejects(
    interrupt(h.ctx, { threadId: THREAD, messageId: "msg_nothere" }),
    (e) => codeOf(e) === "validation.not_found",
  );
});

// ---- set_mode, set_model, switch

test("set_mode makes one lead, demotes the old lead, saves it, and a reopened thread keeps it", async () => {
  const h = harness({ threads: [THREAD_SPEC] });
  const p = scriptedProvider({ script: done });
  const engine = h.runtime({ openSession: p.openSession, schedule: NO_BEAT });

  const out = await setMode(h.ctx, { threadId: THREAD, agentId: "agt_docs", mode: "lead" });
  assert.deepEqual(
    out,
    { mode: "lead", leadAgentId: "agt_docs" },
    "the handler opens the thread from threads.get first",
  );
  assert.deepEqual(contractErrors("engine.set_mode", "out", out), []);
  assert.deepEqual(
    engine.agents(THREAD).map((a) => `${a.id}:${a.mode}`),
    ["agt_intake:listen", "agt_docs:lead", "agt_billing:listen"],
  );
  assert.equal(h.named("agent.mode_changed")[0]?.payload["agentId"], "agt_docs");
  assert.deepEqual(
    h
      .rows("SELECT agent_id, mode FROM engine_agent_state ORDER BY agent_id")
      .map((r) => `${String(r["agent_id"])}:${String(r["mode"])}`),
    ["agt_docs:lead", "agt_intake:listen"],
  );

  // A second host opens the same thread: threads.get still says intake leads, the saved modes win.
  const other = harness({ raw: h.raw, threads: [THREAD_SPEC] });
  const engine2 = createEngineRuntime({
    db: other.db,
    dev: true,
    holder: "host:b",
    openSession: p.openSession,
    schedule: NO_BEAT,
  });
  bindEngine(engine2);
  const again = await setMode(other.ctx, { threadId: THREAD, agentId: "agt_docs", mode: "lead" });
  assert.equal(again.leadAgentId, "agt_docs");
  assert.deepEqual(
    engine2
      .agents(THREAD)
      .filter((a) => a.mode === "lead")
      .map((a) => a.id),
    ["agt_docs"],
  );

  const gone = await setMode(h.ctx, { threadId: THREAD, agentId: "agt_nobody", mode: "lead" }).catch((e: unknown) => e);
  assert.equal(codeOf(gone), "validation.not_found");
  assert.deepEqual(assertEventsConform(h), []);
});

test("set_mode to listen leaves the thread with no lead and the composer says nobody will reply", async () => {
  const h = harness({ threads: [THREAD_SPEC] });
  const engine = h.runtime({ openSession: scriptedProvider({ script: done }).openSession, schedule: NO_BEAT });
  const out = await setMode(h.ctx, { threadId: THREAD, agentId: "agt_intake", mode: "listen" });
  assert.deepEqual(out, { mode: "listen", leadAgentId: null });
  assert.equal(engine.preview(THREAD, { author: DANA }).responders.length, 0);
});

test("an agent that joined after the chat was opened here can be given a model before the next message", async () => {
  const spec = { ...THREAD_SPEC, agents: THREAD_SPEC.agents.filter((a) => a.agentId !== "agt_docs") };
  const h = harness({ threads: [spec] });
  const engine = h.runtime({ openSession: scriptedProvider({ script: done }).openSession, schedule: NO_BEAT });
  await setModel(h.ctx, { threadId: THREAD, agentId: "agt_intake", effort: "low" });
  const pick = (): Promise<unknown> => setModel(h.ctx, { threadId: THREAD, agentId: "agt_docs", model: "gpt-5" }).catch((e: unknown) => e);
  assert.equal(codeOf(await pick()), "validation.not_found", "not in the chat: refused");
  spec.agents.push({ agentId: "agt_docs", mode: "listen" });
  assert.deepEqual(await pick(), { model: "gpt-5", provider: "openai" });
  assert.deepEqual(engine.agents(THREAD).map((a) => [a.id, a.mode]), [["agt_intake", "lead"], ["agt_billing", "listen"], ["agt_docs", "listen"]]);
  assert.equal(engine.agents(THREAD).find((a) => a.id === "agt_docs")?.model, "gpt-5");
  assert.deepEqual(assertEventsConform(h), []);
});

test("an agent that joined after the chat was opened here can be made lead, or told to listen, before the next message", async () => {
  for (const [joins, mode, leads] of [["listen", "lead", "agt_docs"], ["lead", "listen", null]] as const) {
    const agents: Array<{ agentId: string; mode: "lead" | "listen"; model?: string }> = THREAD_SPEC.agents.filter((a) => a.agentId !== "agt_docs");
    const spec = { ...THREAD_SPEC, agents };
    const h = harness({ threads: [spec] });
    const engine = h.runtime({ openSession: scriptedProvider({ script: done }).openSession, schedule: NO_BEAT });
    await setMode(h.ctx, { threadId: THREAD, agentId: "agt_billing", mode: "listen" });
    const pick = (): Promise<unknown> => setMode(h.ctx, { threadId: THREAD, agentId: "agt_docs", mode }).catch((e: unknown) => e);
    assert.equal(codeOf(await pick()), "validation.not_found", "not in the chat: refused");
    // a chat has one lead: a newcomer who leads took it from the one before
    if (joins === "lead") spec.agents = spec.agents.map((a) => ({ ...a, mode: "listen" }));
    spec.agents.push({ agentId: "agt_docs", mode: joins });
    assert.deepEqual(await pick(), { mode, leadAgentId: leads });
    assert.deepEqual(engine.agents(THREAD).map((a) => [a.id, a.mode]), [["agt_intake", "listen"], ["agt_billing", "listen"], ["agt_docs", mode]]);
    const saved = h.rows("SELECT agent_id, mode FROM engine_agent_state ORDER BY agent_id").map((r) => [r["agent_id"], r["mode"]]);
    assert.deepEqual(saved, [["agt_billing", "listen"], ["agt_docs", mode], ["agt_intake", "listen"]], "a reopened chat has the same lead");
    assert.deepEqual(assertEventsConform(h), []);
  }
});

test("set_model keeps the provider, effort and account, and tells the thread", async () => {
  const h = harness({ threads: [THREAD_SPEC] });
  const engine = h.runtime({ openSession: scriptedProvider({ script: done }).openSession, schedule: NO_BEAT });
  const out = await setModel(h.ctx, {
    threadId: THREAD,
    agentId: "agt_intake",
    model: "gpt-5",
    effort: "high",
    accountRef: "#Team_OpenAI_Key",
  });
  assert.deepEqual(out, { model: "gpt-5", provider: "openai", effort: "high", accountRef: "#Team_OpenAI_Key" });
  assert.deepEqual(contractErrors("engine.set_model", "out", out), []);
  assert.equal(engine.agents(THREAD).find((a) => a.id === "agt_intake")?.model, "gpt-5");
  assert.equal(engine.agents(THREAD).find((a) => a.id === "agt_intake")?.accountRef, "#Team_OpenAI_Key");
  assert.equal(engine.agents(THREAD).find((a) => a.id === "agt_intake")?.effort, "high");
  // Only the effort changes next: the rest stays as saved.
  const next = await setModel(h.ctx, { threadId: THREAD, agentId: "agt_intake", effort: "low" });
  assert.deepEqual(next, { model: "gpt-5", provider: "openai", effort: "low", accountRef: "#Team_OpenAI_Key" });
  assert.equal(engine.agents(THREAD).find((a) => a.id === "agt_intake")?.effort, "low");
  // the picked account and the effort both reach the chat row, which the engine reads before every turn (also after a restart)
  assert.deepEqual(
    h.called.filter((c) => c.cap === "threads.agent.configure").map((c) => c.input),
    [
      { threadId: THREAD, agentId: "agt_intake", accountRef: "#Team_OpenAI_Key", model: "gpt-5", provider: "openai", effort: "high" },
      { threadId: THREAD, agentId: "agt_intake", effort: "low" },
    ],
  );
  assert.equal(h.named("agent.model_changed").length, 2);
  assert.deepEqual(assertEventsConform(h), []);
  const none = await setModel(h.ctx, { threadId: THREAD, agentId: "agt_docs", effort: "low" }).catch((e: unknown) => e);
  assert.equal(codeOf(none), "validation.precondition_failed", "an agent with no model yet needs one named");
});

test("picking another model settles effort to what the new model knows, and clears it when it knows none", async () => {
  const h = harness({
    threads: [THREAD_SPEC],
    modelRows: [
      { model: "claude-opus-5-6", provider: "anthropic", allowed: true, efforts: ["low", "medium", "high", "xhigh", "max"] },
      { model: "gpt-5.5", provider: "openai", allowed: true, efforts: ["low", "medium", "high", "xhigh"], defaultEffort: "medium" },
      { model: "grok-4.6", provider: "xai", allowed: true },
    ],
  });
  const engine = h.runtime({ openSession: scriptedProvider({ script: done }).openSession, schedule: NO_BEAT });
  const at = (): EngineAgent | undefined => engine.agents(THREAD).find((a) => a.id === "agt_intake");
  const saved = (): unknown =>
    h.rows("SELECT effort FROM engine_agent_state WHERE thread_id = ? AND agent_id = ?", THREAD, "agt_intake")[0]?.["effort"];
  await setModel(h.ctx, { threadId: THREAD, agentId: "agt_intake", model: "claude-opus-5-6", effort: "max", accountRef: "#Team" });
  assert.equal(at()?.effort, "max");
  const limited = await setModel(h.ctx, { threadId: THREAD, agentId: "agt_intake", model: "gpt-5.5" });
  assert.equal(limited.effort, "medium");
  assert.equal(at()?.effort, "medium");
  assert.equal(saved(), "medium");
  assert.equal(h.calls("threads.agent.configure").at(-1)?.input["effort"], "medium");
  await setModel(h.ctx, { threadId: THREAD, agentId: "agt_intake", model: "claude-opus-5-6", effort: "max" });
  const cleared = await setModel(h.ctx, { threadId: THREAD, agentId: "agt_intake", model: "grok-4.6" });
  assert.deepEqual(cleared, { model: "grok-4.6", provider: "xai", accountRef: "#Team" });
  assert.equal(at()?.effort, undefined);
  assert.equal(saved(), null);
  assert.equal(h.calls("threads.agent.configure").at(-1)?.input["effort"], null);
  assert.deepEqual(contractErrors("engine.set_model", "out", cleared), []);
});

test("the model list says what an agent of the chat runs on: what it started with, then what was picked", async () => {
  const h = harness({ threads: [THREAD_SPEC] });
  h.runtime({ openSession: scriptedProvider({ script: done }).openSession, schedule: NO_BEAT });
  const ctx: typeof h.ctx = {
    ...h.ctx,
    call: (cap, input) => (cap === "providers.list" ? Promise.resolve({ providers: [] }) : h.ctx.call(cap, input)),
  };
  const before = await modelsList(ctx, { threadId: THREAD, agentId: "agt_intake", probe: false });
  assert.deepEqual(before.picked, { model: "claude-sonnet-5-5" });
  await setModel(h.ctx, { threadId: THREAD, agentId: "agt_intake", model: "gpt-5", accountRef: "#Team_OpenAI_Key" });
  const after = await modelsList(ctx, { threadId: THREAD, agentId: "agt_intake", probe: false });
  assert.deepEqual(after.picked, { model: "gpt-5", accountRef: "#Team_OpenAI_Key" });
  assert.deepEqual(contractErrors("engine.models.list", "out", after), []);
  assert.equal((await modelsList(ctx, { threadId: THREAD, probe: false })).picked, undefined);
});

test("the model list says which model last answered for that agent of the chat", async () => {
  const h = harness({ threads: [THREAD_SPEC] });
  h.runtime({ openSession: scriptedProvider({ script: done }).openSession, schedule: NO_BEAT });
  const ctx: typeof h.ctx = {
    ...h.ctx,
    call: (cap, input) => (cap === "providers.list" ? Promise.resolve({ providers: [] }) : h.ctx.call(cap, input)),
  };
  const read = () => modelsList(ctx, { threadId: THREAD, agentId: "agt_intake", probe: false });
  assert.equal((await read()).picked?.ran, undefined, "nothing answered yet");
  const turn = (id: string, agent: string, model: string, state: string, at: number): void => {
    h.db.run(
      "INSERT INTO engine_turns (turn_id, thread_id, agent_id, asker, engine, model, placement, state, trace_id, qseq, started_at, tokens_in, tokens_out, cost_micros) VALUES (?, ?, ?, 'usr_dana', 'x', ?, 'x', ?, 'x', ?, ?, 0, 0, 0)",
      id, THREAD, agent, model, state, at, at,
    );
  };
  turn("turn_1", "agt_intake", "claude-opus-5-5", "completed", 1);
  turn("turn_2", "agt_intake", "claude-sonnet-5-5-20250929", "completed", 2);
  turn("turn_3", "agt_intake", "claude-opus-5-5", "failed", 3);
  turn("turn_4", "agt_docs", "gpt-5", "completed", 4);
  turn("turn_5", "agt_intake", "", "completed", 5);
  const out = await read();
  assert.equal(out.picked?.ran, "claude-sonnet-5-5", "the last finished answer, without the vendor's date stamp");
  assert.deepEqual(contractErrors("engine.models.list", "out", out), []);
});

test("switch changes the engine from the next turn and says so in one quiet line", async () => {
  const h = harness({ threads: [THREAD_SPEC] });
  const p = scriptedProvider({ script: done });
  const engine = h.runtime({ openSession: p.openSession, schedule: NO_BEAT });
  engine.openThread({ id: THREAD, kind: "chat", starter: "usr_dana", agents: agents() });
  for (let i = 0; i < 3; i++) {
    engine.receive({ threadId: THREAD, author: DANA, body: `message ${i}` });
    await engine.idle(THREAD);
  }

  const out = await switchEngine(h.ctx, { threadId: THREAD, driver: "codex", model: "gpt-5-codex" });
  assert.equal(out.engine, "codex");
  assert.equal(out.handoffTurns, 3);
  assert.equal(out.quietLine, "Switched to Codex, picked up from the summary and the last 3 turns");
  assert.deepEqual(contractErrors("engine.switch", "out", out), []);
  assert.equal(engine.agents(THREAD).find((a) => a.id === "agt_intake")?.model, "gpt-5-codex");
  const ev = h.named("turn.engine_switched")[0]?.payload;
  assert.equal(ev?.["to"], "codex");
  assert.equal(ev?.["handoffTurns"], 3);
  assert.equal(h.named("agent.model_changed").length, 1);

  engine.receive({ threadId: THREAD, author: DANA, body: "after the switch" });
  await engine.idle(THREAD);
  assert.equal(p.sessions.at(-1)?.spec.agent.model, "gpt-5-codex");
  assert.deepEqual(assertEventsConform(h), []);
});

test("switch with nobody leading needs an agent; a paused Space refuses the switch", async () => {
  const h = harness({ threads: [THREAD_SPEC] });
  h.runtime({ openSession: scriptedProvider({ script: done }).openSession, schedule: NO_BEAT });
  await setMode(h.ctx, { threadId: THREAD, agentId: "agt_intake", mode: "listen" });
  const noLead = await switchEngine(h.ctx, { threadId: THREAD, driver: "grok", model: "grok-4" }).catch(
    (e: unknown) => e,
  );
  assert.equal(codeOf(noLead), "validation.precondition_failed");
  await handlers["engine.spend.pause_all"]?.(h.ctx as never, { reason: "month end" });
  const paused = await switchEngine(h.ctx, {
    threadId: THREAD,
    agentId: "agt_intake",
    driver: "grok",
    model: "grok-4",
  }).catch((e: unknown) => e);
  assert.equal(codeOf(paused), "permission.limit");
});

test("the handler table covers the control and account capabilities", () => {
  for (const name of [
    "engine.interrupt",
    "engine.stop",
    "engine.stop_all",
    "engine.set_mode",
    "engine.set_model",
    "engine.switch",
    "engine.probe_account",
    "engine.accounts.list",
    "engine.account.resolve",
  ]) {
    assert.equal(typeof handlers[name], "function", name);
  }
});

test("switch refuses up front, in words, when no account the asker may use serves the target, and leaves the chat as it was", async () => {
  const h = harness({
    threads: [THREAD_SPEC],
    accounts: [{ ref: "#Dana_Claude", driver: "claude_code" }],
    modelRows: [{ model: "claude-sonnet-5-5", allowed: true }],
  });
  const p = scriptedProvider({ script: done });
  const engine = h.runtime({ openSession: p.openSession, schedule: NO_BEAT });
  engine.openThread({ id: THREAD, kind: "chat", starter: "usr_dana", agents: agents() });
  const before = engine.agents(THREAD).find((a) => a.id === "agt_intake")?.model;
  const err = await switchEngine(h.ctx, { threadId: THREAD, driver: "codex", model: "gpt-5" }).catch((e: unknown) => e);
  assert.equal(codeOf(err), "validation.precondition_failed");
  assert.match(
    (err as { error: { message: string } }).error.message,
    /^No account here can run GPT-5\. Add a Codex sign-in in Vault\.$/,
  );
  assert.equal(engine.agents(THREAD).find((a) => a.id === "agt_intake")?.model, before, "nothing was switched");
  assert.equal(h.named("turn.engine_switched").length, 0);
  const key = await switchEngine(h.ctx, { threadId: THREAD, driver: "openai", model: "gpt-5" }).catch(
    (e: unknown) => e,
  );
  assert.match((key as { error: { message: string } }).error.message, /Add an OpenAI key in Vault\./);
  // a Codex account that works, a Space key row that serves the model, or the named account: each lets it through
  for (const o of [
    { accounts: [{ ref: "#Dana_Codex", driver: "codex" }] },
    { accounts: [], modelRows: [{ model: "gpt-5", allowed: true }] },
  ]) {
    const g = harness({ threads: [THREAD_SPEC], ...o });
    const e2 = g.runtime({ openSession: p.openSession, schedule: NO_BEAT });
    e2.openThread({ id: THREAD, kind: "chat", starter: "usr_dana", agents: agents() });
    assert.equal((await switchEngine(g.ctx, { threadId: THREAD, driver: "codex", model: "gpt-5" })).engine, "codex");
  }
  const expired = harness({
    threads: [THREAD_SPEC],
    accounts: [{ ref: "#Dana_Codex", driver: "codex", status: "expired" }],
    modelRows: [],
  });
  const e3 = expired.runtime({ openSession: p.openSession, schedule: NO_BEAT });
  e3.openThread({ id: THREAD, kind: "chat", starter: "usr_dana", agents: agents() });
  assert.equal(
    codeOf(
      await switchEngine(expired.ctx, { threadId: THREAD, driver: "codex", model: "gpt-5" }).catch((e: unknown) => e),
    ),
    "validation.precondition_failed",
    "a signed-out sign-in does not serve",
  );
  // an account list that cannot be read leaves the switch as it was
  const blind = harness({ threads: [THREAD_SPEC] });
  const e4 = blind.runtime({ openSession: p.openSession, schedule: NO_BEAT });
  e4.openThread({ id: THREAD, kind: "chat", starter: "usr_dana", agents: agents() });
  assert.equal((await switchEngine(blind.ctx, { threadId: THREAD, driver: "codex", model: "gpt-5" })).engine, "codex");
});

test("picks that are taken back leave the engine too: only the server may do it, and only what it names in that chat", async () => {
  const h = harness();
  const p = scriptedProvider({ script: done });
  const engine = h.runtime({ openSession: p.openSession, schedule: NO_BEAT });
  bindEngine(engine);
  engine.openThread({ id: THREAD, kind: "chat", starter: "usr_dana", agents: agents().map((a) => ({ ...a, model: "gpt-4o-mini", accountRef: a.id === "agt_intake" ? "#B" : "#A" })) });
  for (const [thread, agent, ref] of [[THREAD, "agt_intake", "#B"], [THREAD, "agt_docs", "#A"], ["thr_other", "agt_intake", "#B"]] as const)
    h.ctx.db.run("INSERT INTO engine_agent_state (thread_id, agent_id, mode, model, provider, account_ref, engine, updated_at) VALUES (?, ?, 'lead', 'gpt-4o-mini', 'openai', ?, 'openai', 1)", thread, agent, ref);
  const kept = () => (h.ctx.db.all("SELECT mode, model, provider, account_ref, engine FROM engine_agent_state ORDER BY rowid") as Record<string, unknown>[]).map((r) => Object.values(r).join(" "));
  const open = () => engine.agents(THREAD).slice(0, 2).map((a) => [a.model, a.accountRef]);
  const it = { threadId: THREAD, agentId: "agt_intake", accounts: ["#B"], models: ["gpt-4o-mini"] };
  const before = [kept(), open()];

  assert.throws(() => forgetPicks(h.ctx, it), (e) => codeOf(e) === "permission.no_grant", "a person can not");
  assert.throws(() => picksOf(h.ctx, { agentId: "agt_intake" }), (e) => codeOf(e) === "permission.no_grant");
  const host = { ...h.ctx, principal: { kind: "service" as const, id: "svc_host" } };
  assert.deepEqual(picksOf(host, { agentId: "agt_intake" }).picks.map((x) => ({ ...x })), [THREAD, "thr_other"].map((threadId) => ({ threadId, model: "gpt-4o-mini", accountRef: "#B" })));
  forgetPicks(host, { ...it, accounts: ["#C"], models: ["other"] });
  assert.deepEqual([kept(), open()], before, "its person chose something else in the meantime");
  forgetPicks(host, { ...it, models: [] });
  assert.deepEqual(open(), [["gpt-4o-mini", undefined], ["gpt-4o-mini", "#A"]], "only the account");
  forgetPicks(host, it);
  assert.deepEqual(kept(), ["lead    ", "lead gpt-4o-mini openai #A openai", "lead gpt-4o-mini openai #B openai"]);
  assert.deepEqual(open(), [[undefined, undefined], ["gpt-4o-mini", "#A"]]);
  forgetPicks(host, { ...it, threadId: "thr_other" });
  assert.equal(kept()[2], "lead    ", "also in a chat that is not open");
});
