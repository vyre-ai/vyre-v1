// The run of a routine ends the moment its agent's answer is saved, on the real runtime: nobody waits for the next start of the server to see it done.
import test from "node:test";
import assert from "node:assert/strict";
import { consumers, handlers, hostSeams } from "../impl.ts";
import { ensureRuntime } from "../runtime.ts";
import { bindEngine, wasParked } from "../projections.ts";
import { harness } from "../fixtures/harness.ts";
import { onRoutineRun, onRoutineRunStopped, settleRoutineRuns } from "../handlers/routine-run.ts";
import type { RoutineHost } from "../handlers/routine-run.ts";
import type { EngineCtx } from "../projections.ts";
import { scriptedProvider } from "../../../agent/src/turn-engine/scripted-session.ts";
import { until } from "../../../agent/src/turn-engine/harness.ts";
import type { EngineHostSeam } from "../runtime.ts";
import type { TurnEngine } from "../../../agent/src/turn-engine/index.ts";

const THREAD = {
  threadId: "thr_est",
  kind: "chat",
  starter: "usr_dana",
  agents: [{ agentId: "agt_intake", mode: "lead" as const }],
};
const ROUTINE = { routineId: "rtn_1", agentId: "agt_intake", title: "Greet", prompt: "Say hello." };

interface Play {
  script: unknown[];
  /** every call is held on one card, and another chat waits for its answer already */
  heldElsewhere?: boolean;
  /** what happens while the turn is written down */
  recording?: () => Promise<void>;
  /** what happens while the cost of the turn is booked */
  metering?: (engine: TurnEngine) => Promise<void>;
  /** what a tool call answers */
  invoke?: () => Promise<unknown>;
  script2?: unknown[];
  /** holds the model before its second event, so a Stop can land while it writes */
  writing?: (index: number) => Promise<void> | void;
  /** what the Gate holds */
  holds?: Array<{ id: string; taskId: string; threadId: string; agentId: string; actingFor: string; createdAt?: number }>;
  /** how many of them the Gate lists at a time */
  page?: number;
}
/** The routine starts on the real runtime, and the runs it ended are kept in the order they were told. */
async function play(p: Play, started?: (engine: TurnEngine) => void): Promise<{ clock: { t: number }; ended: unknown[]; dropped: unknown[]; engine: TurnEngine; ctx: EngineCtx; host: RoutineHost }> {
  bindEngine(null);
  const h = harness({ threads: [THREAD] });
  const ended: unknown[] = [];
  const dropped: unknown[] = [];
  let engine: TurnEngine | undefined;
  const answers: Record<string, (input: never, as?: string) => unknown> = {
    "gate.holds.list": (i: { cursor?: string }) => {
      const from = Number(i.cursor ?? 0);
      const to = from + (p.page ?? (p.holds ?? []).length);
      return {
        holds: (p.holds ?? []).slice(from, to).map((x) => ({ id: x.id, taskId: x.taskId, principal: { kind: "agent", id: x.agentId }, actingFor: x.actingFor, createdAt: x.createdAt ?? h.clock.t })),
        ...(to < (p.holds ?? []).length ? { next: String(to) } : {}),
      };
    },
    "gate.holds.chat": (i: { holdId: string }) => ({ threadId: p.holds?.find((x) => x.id === i.holdId)?.threadId }),
    "tasks.withdraw": (i: { taskId: string }) => dropped.push(i.taskId),
    "chat.question.withdraw": (i: { threadId: string; blockId: string }, as?: string) => dropped.push([i.threadId, i.blockId, as]),
    "threads.get": () => ({ thread: THREAD }),
    "agents.status": () => ({ status: "awake" }),
    "agents.routines.list": () => ({ routines: [ROUTINE] }),
    "runs.get": () => ({ run: { id: "run_1", trigger: { messageId: "msg_1", threadId: THREAD.threadId } } }),
    "chat.message.get": () => ({ message: { body: "Hi" } }),
    "runs.record_step": () => ({}),
    "runs.finish": (i: { runId: string; status: string; error?: { code: string } }) =>
      ended.push([i.runId, i.status, ...(i.error?.code === "asked_elsewhere" ? [i.error.code] : [])]),
    "engine.account.resolve": () => ({ accountRef: "#Dana", payer: "usr_dana", reason: "starter", allowed: true }),
    "engine.accounts.list": () => ({
      accounts: [{ ref: "#Dana", driver: "claude_code", kind: "subscription", status: "ok" }],
    }),
    "engine.spend.agent_gate": async () => ({}), // no money limit here
    "gate.text.outside": () => ({ outside: [] }), // a person's own routine
    "engine.turn.record_usage": async () => {
      await p.metering?.(engine!);
      return {};
    },
  };
  const host = {
    holder: "host:one",
    openSession: scriptedProvider({ script: (i: { resumed?: unknown }) => (i.resumed && p.script2 ? p.script2 : p.script) as never, ...(p.writing ? { beforeEvent: p.writing } : {}) }).openSession,
    now: () => h.clock.t,
    space: "spc_test",
    invoke:
      p.invoke ??
      (async () =>
        p.heldElsewhere ? { status: "held", taskId: "tsk_ann", traceId: "trace_1" } : { ok: true, status: 200, body: {} }),
    call: async (cap: string, input: unknown, as?: string) => {
      if (cap === "engine.spend.agent_gate") return {}; // no limit is used up
      if (cap === "engine.turn.record") {
        await p.recording?.();
        return handlers[cap]!(h.server as never, input as never);
      }
      const answer = answers[cap];
      if (!answer) throw new Error(`unexpected ${cap}`);
      return answer(input as never, as);
    },
    postAs: async () => ({}),
  } as unknown as EngineHostSeam;
  hostSeams.setEngineHost(host);
  const running = (engine = (await ensureRuntime(h.ctx))!);
  started?.(running);
  const open = async (): Promise<void> =>
    running.openThread({
      id: THREAD.threadId,
      kind: "chat",
      starter: "usr_dana",
      agents: [{ id: "agt_intake", mode: "lead" }],
    } as never);
  if (p.heldElsewhere) {
    running.openThread({ id: "thr_other", kind: "chat", starter: "usr_dana", agents: [{ id: "agt_intake", mode: "lead" }] } as never);
    running.receive({ threadId: "thr_other", author: { kind: "person", id: "usr_dana" }, body: "Do it" } as never);
    await until(() => running.turns("thr_other")[0]?.state === "waiting");
  }
  await onRoutineRun(h.ctx, host as never, running, open, {
    payload: {
      agentId: ROUTINE.agentId,
      routineId: ROUTINE.routineId,
      runId: "run_1",
      ownerId: "usr_dana",
      requestedBy: "watch:msg_1",
    },
  });
  return { clock: h.clock, ended, dropped, engine: running, ctx: h.ctx, host: host as unknown as RoutineHost };
}
const rounds = async (n: number): Promise<void> => {
  for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r));
};

for (const [when, wait] of [
  ["at once", 0],
  ["later than the answer", 20],
] as const)
  test(`a routine run ends well as soon as its agent's answer is saved, once; the turn is written down ${when}`, async () => {
    const { ended, engine } = await play({
      script: [{ type: "text", text: "Hello." }, { type: "done" }],
      recording: () => rounds(wait),
    });
    await engine.idle(THREAD.threadId);
    await until(() => ended.length > 0);
    assert.deepEqual(ended, [["run_1", "succeeded"]]);
  });

for (const [when, speaks] of [
  ["nobody else speaks", false],
  ["another agent speaks before the failed turn has said so", true],
] as const)
  test(`a routine run whose turn failed ends as failed, when ${when}`, async () => {
    const { ended, engine } = await play({
      script: [
        { type: "text", text: "Hel" },
        { type: "usage", inputTokens: 5, outputTokens: 5 },
        { type: "error", code: "engine_error", message: "model broke" },
      ],
      metering: async (engine) => {
        if (speaks)
          engine.receive({
            threadId: THREAD.threadId,
            author: { kind: "agent", id: "agt_other" },
            mentions: [],
            depth: 0,
            body: "By the way",
          });
        await rounds(20); // who hears the other agent's message has its turn before the failed one goes on
      },
    });
    await engine.idle(THREAD.threadId);
    await until(() => ended.length > 0);
    assert.deepEqual(ended, [["run_1", "failed"]]);
  });

test("a routine run whose request is on another chat's card already does not end well: nothing was done", async () => {
  const { ended, engine } = await play({
    script: [
      { type: "tool_call", id: "call_1", name: "tasks_list", input: {} },
      { type: "text", text: "It waits for an answer." },
      { type: "done" },
    ],
    heldElsewhere: true,
  });
  await engine.idle(THREAD.threadId);
  await until(() => ended.length > 0);
  assert.deepEqual(engine.turns(THREAD.threadId).map((t) => t.state), ["completed"]);
  assert.deepEqual(ended, [["run_1", "failed", "asked_elsewhere"]]);
});

const HELD = async () => ({ status: "held", taskId: "tsk_ask", traceId: "tr_1" });
const ASKS = [{ type: "tool_call", id: "call_1", name: "tasks_create", input: { title: "x" } }, { type: "done" }];

test("a routine run that waited for a yes is finished when the agent has answered after it", async () => {
  const { ended, engine, ctx, host } = await play({ script: ASKS, script2: [{ type: "text", text: "Done." }, { type: "done" }], invoke: HELD });
  await engine.idle(THREAD.threadId);
  assert.deepEqual(ended, [], "it waits for the person");
  // a server that starts while the card is open leaves the run waiting
  await settleRoutineRuns(ctx, host);
  assert.deepEqual(ended, [], "it still waits after a start");
  assert.notEqual(engine.resume("tsk_ask", { approved: true, result: { ok: true, content: {} } }), null);
  await engine.idle(THREAD.threadId);
  await rounds(100);
  assert.deepEqual(ended, [["run_1", "succeeded"]]);
});

test("a routine run that got its yes, and whose next request is on another chat's card already, does not end well", async () => {
  // the other chat waits on tsk_ann; the run waits on its own card first, and asks for what is on tsk_ann after the yes
  const cards = ["tsk_ann", "tsk_ask", "tsk_ann"];
  const { ended, engine } = await play({
    script: ASKS,
    script2: [
      { type: "tool_call", id: "call_2", name: "tasks_create", input: { title: "y" } },
      { type: "text", text: "It waits for an answer." },
      { type: "done" },
    ],
    heldElsewhere: true,
    invoke: async () => ({ status: "held", taskId: cards.shift(), traceId: "tr_1" }),
  });
  await engine.idle(THREAD.threadId);
  assert.deepEqual(ended, [], "it waits for its own card");
  assert.notEqual(engine.resume("tsk_ask", { approved: true, result: { ok: true, content: {} } }), null);
  await until(() => ended.length > 0);
  assert.deepEqual(ended, [["run_1", "failed", "asked_elsewhere"]]);
});

test("Stop in a chat while the card is open ends the run as stopped and takes the card back, so a later yes does nothing", async () => {
  const { ended, dropped, engine, ctx, host } = await play({ script: ASKS, invoke: HELD });
  await engine.idle(THREAD.threadId);
  await engine.stop(THREAD.threadId, { clearQueue: true, by: { id: "usr_dana", kind: "person" } });
  await rounds(100);
  assert.deepEqual(ended, [["run_1", "stopped"]]);
  assert.deepEqual(dropped, ["tsk_ask"]);
  assert.equal(engine.resume("tsk_ask", { approved: true, result: { ok: true, content: {} } }), null);
  await settleRoutineRuns(ctx, host);
  assert.equal(ended.length, 1, "told once");
});

test("Stop on the whole chat, as the chat's button sends it, lets a waiting answer go too and takes its card back", async () => {
  const { dropped, engine } = await play({ script: ASKS, invoke: HELD });
  await engine.idle(THREAD.threadId);
  await engine.stop(THREAD.threadId, { clearQueue: false, by: { id: "usr_dana", kind: "person" } });
  await rounds(100);
  assert.deepEqual(dropped, ["tsk_ask"]);
  assert.deepEqual(engine.waiting(THREAD.threadId), []);
});

test("Stop while the agent waits for the answer to its question takes the question back, in the chat it was asked in", async () => {
  const { dropped, engine } = await play({
    script: [{ type: "tool_call", id: "call_1", name: "ask_question", input: { prompt: "Which price?", mode: "single", options: [{ key: "a", label: "29" }, { key: "b", label: "35" }] } }, { type: "done" }],
    invoke: async () => ({ status: "ok", output: { blockId: "blk_ask", messageId: "msg_ask" }, traceId: "tr_1" }),
  });
  await engine.idle(THREAD.threadId);
  assert.deepEqual(engine.waiting(THREAD.threadId).map((w) => w.taskId), ["blk_ask"], "it waits for the answer");
  await engine.stop(THREAD.threadId, { clearQueue: true, by: { id: "usr_dana", kind: "person" } });
  await rounds(100);
  assert.deepEqual(dropped, [["thr_est", "blk_ask", "usr_dana"]], "for a person: the server refuses an agent that acts for nobody");
  assert.deepEqual(engine.waiting(THREAD.threadId), []);
});

test("Stop while the agent's question is still being written takes it back for the person it works for", async () => {
  let stopping: Promise<unknown> | undefined;
  let running: TurnEngine | undefined;
  const { dropped, engine } = await play({
    script: [{ type: "tool_call", id: "call_1", name: "ask_question", input: { prompt: "Which price?", mode: "single", options: [{ key: "a", label: "29" }, { key: "b", label: "35" }] } }, { type: "done" }],
    invoke: async () => {
      await until(() => running !== undefined);
      stopping = running!.stop(THREAD.threadId, { clearQueue: true, by: { id: "usr_dana", kind: "person" } });
      await rounds(5);
      return { status: "ok", output: { blockId: "blk_late", messageId: "msg_ask" }, traceId: "tr_1" };
    },
  }, (e) => (running = e));
  await engine.idle(THREAD.threadId);
  await stopping;
  await rounds(100);
  assert.deepEqual(dropped, [["thr_est", "blk_late", "usr_dana"]]);
});

test("a guest's Stop on the whole chat leaves the card of somebody else's answer, and takes back their own", async () => {
  const { dropped, engine } = await play({ script: ASKS, invoke: HELD });
  await engine.idle(THREAD.threadId);
  await engine.stop(THREAD.threadId, { clearQueue: false, askedBy: "usr_guest", by: { id: "usr_guest", kind: "guest" } });
  await rounds(100);
  assert.deepEqual(dropped, []);
  await engine.stop(THREAD.threadId, { clearQueue: false, askedBy: "usr_dana", by: { id: "usr_dana", kind: "guest" } });
  await rounds(100);
  assert.deepEqual(dropped, ["tsk_ask"]);
});

test("stopping the run itself while its card is open takes the card back and leaves nothing waiting", async () => {
  const { dropped, engine, ctx } = await play({ script: ASKS, invoke: HELD });
  await engine.idle(THREAD.threadId);
  await rounds(100);
  assert.deepEqual(await onRoutineRunStopped(ctx, engine, async () => {}, "run_1"), ["run_1"]);
  await rounds(100);
  assert.deepEqual(dropped, ["tsk_ask"]);
  assert.deepEqual(engine.waiting(THREAD.threadId), []);
  assert.equal(engine.resume("tsk_ask", { approved: true, result: { ok: true, content: {} } }), null);
});

test("a restart of the app for an update takes no card back", async () => {
  const { dropped, engine } = await play({ script: ASKS, invoke: HELD });
  await engine.idle(THREAD.threadId);
  await engine.stop(THREAD.threadId, { clearQueue: true, reason: "update" });
  await rounds(100);
  assert.deepEqual(dropped, []);
});

const card = (n: string, over: Partial<NonNullable<Play["holds"]>[number]> = {}) => ({ id: `hld_${n}`, taskId: `tsk_${n}`, threadId: THREAD.threadId, agentId: "agt_intake", actingFor: "usr_dana", ...over });

test("Stop while the agent is still writing takes back every card that answer raised, and no other", async () => {
  // a command-line engine hears "this waits for a yes" and writes on: the turn never parks
  const { ended, dropped, engine } = await play({
    script: [{ type: "text", text: "It waits for a yes." }, { type: "text", text: " Meanwhile" }, { type: "done" }],
    writing: (i) => (i === 1 ? new Promise<void>(() => {}) : undefined),
    holds: [
      card("mine"),
      card("second"),
      card("earlier", { createdAt: 0 }),
      card("elsewhere", { threadId: "thr_other" }),
      card("colleague", { agentId: "agt_other" }),
    ],
  });
  await rounds(100);
  await engine.stop(THREAD.threadId, { clearQueue: true, by: { id: "usr_dana", kind: "person" } });
  await rounds(100);
  assert.deepEqual(ended, [["run_1", "stopped"]]);
  assert.deepEqual(dropped, ["tsk_mine", "tsk_second"]);
});

test("an app restart for an update while the agent writes takes no card back", async () => {
  const { dropped, engine } = await play({
    script: [{ type: "text", text: "It waits for a yes." }, { type: "text", text: " Meanwhile" }, { type: "done" }],
    writing: (i) => (i === 1 ? new Promise<void>(() => {}) : undefined),
    holds: [card("mine")],
  });
  await rounds(100);
  await engine.stop(THREAD.threadId, { clearQueue: true, reason: "update" });
  await rounds(100);
  assert.deepEqual(dropped, []);
});

/** The Gate says a card is made. */
const made = (ctx: EngineCtx, at: number, n: string, agentId = "agt_intake") =>
  consumers["engine.stop_late_card"].run(ctx, { at, payload: { holdId: `hld_${n}`, taskId: `tsk_${n}`, principal: { id: agentId } } } as never);

const writingThenStop = async (p: Pick<Play, "holds" | "page">) => {
  const r = await play({
    script: [{ type: "text", text: "It waits for a yes." }, { type: "text", text: " Meanwhile" }, { type: "done" }],
    writing: (i) => (i === 1 ? new Promise<void>(() => {}) : undefined),
    ...p,
  });
  await rounds(100);
  await r.engine.stop(THREAD.threadId, { clearQueue: true, by: { id: "usr_dana", kind: "person" } });
  await rounds(100);
  return r;
};

test("a card that is finished only after Stop is taken back as it is made, and the agent is not woken about it", async () => {
  // the fixture lists none of them at the Stop: their cards were not finished yet
  const holds: NonNullable<Play["holds"]> = [];
  const { ctx, clock, dropped } = await writingThenStop({ holds });
  holds.push(card("late"), card("elsewhere", { threadId: "thr_other" }), card("colleague", { agentId: "agt_other" }), card("old"), card("muchlater"));
  await made(ctx, clock.t + 100, "late");
  await made(ctx, clock.t + 100, "elsewhere");
  await made(ctx, clock.t + 100, "colleague", "agt_other");
  await made(ctx, clock.t - 1, "old");
  await made(ctx, clock.t + 60_000, "muchlater");
  assert.deepEqual(dropped, ["tsk_late"]);
  assert.equal(wasParked("tsk_late"), true);
});

test("a card of the agent's next answer stays", async () => {
  const holds: NonNullable<Play["holds"]> = [];
  const { ctx, clock, dropped, engine } = await writingThenStop({ holds });
  clock.t += 500;
  engine.wake(THREAD.threadId, "agt_intake", { about: "the next answer", from: "usr_dana" });
  await rounds(100);
  holds.push(card("next"));
  await made(ctx, clock.t, "next");
  assert.deepEqual(dropped, []);
  await engine.stop(THREAD.threadId, { clearQueue: true, reason: "update" });
});

test("Stop takes back the cards on every page of the Gate's list", async () => {
  const { dropped } = await writingThenStop({ holds: [card("one"), card("two"), card("three")], page: 1 });
  assert.deepEqual(dropped, ["tsk_one", "tsk_two", "tsk_three"]);
  assert.equal(wasParked("tsk_three"), true);
});
