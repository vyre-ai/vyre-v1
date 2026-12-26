// The run of a routine ends the moment its agent's answer is saved, on the real runtime: nobody waits for the next start of the server to see it done.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers, hostSeams } from "../impl.ts";
import { ensureRuntime } from "../runtime.ts";
import { bindEngine } from "../projections.ts";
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
  /** what happens while the turn is written down */
  recording?: () => Promise<void>;
  /** what happens while the cost of the turn is booked */
  metering?: (engine: TurnEngine) => Promise<void>;
  /** what a tool call answers */
  invoke?: () => Promise<unknown>;
  script2?: unknown[];
}
/** The routine starts on the real runtime, and the runs it ended are kept in the order they were told. */
async function play(p: Play): Promise<{ ended: unknown[]; dropped: unknown[]; engine: TurnEngine; ctx: EngineCtx; host: RoutineHost }> {
  bindEngine(null);
  const h = harness({ threads: [THREAD] });
  const ended: unknown[] = [];
  const dropped: unknown[] = [];
  let engine: TurnEngine | undefined;
  const answers: Record<string, (input: never) => unknown> = {
    "tasks.withdraw": (i: { taskId: string }) => dropped.push(i.taskId),
    "threads.get": () => ({ thread: THREAD }),
    "agents.status": () => ({ status: "awake" }),
    "agents.routines.list": () => ({ routines: [ROUTINE] }),
    "runs.get": () => ({ run: { id: "run_1", trigger: { messageId: "msg_1", threadId: THREAD.threadId } } }),
    "chat.message.get": () => ({ message: { body: "Hi" } }),
    "runs.record_step": () => ({}),
    "runs.finish": (i: { runId: string; status: string }) => ended.push([i.runId, i.status]),
    "engine.account.resolve": () => ({ accountRef: "#Dana", payer: "usr_dana", reason: "starter", allowed: true }),
    "engine.accounts.list": () => ({
      accounts: [{ ref: "#Dana", driver: "claude_code", kind: "subscription", status: "ok" }],
    }),
    "engine.spend.agent_gate": async () => ({}), // no money limit here
    "engine.turn.record_usage": async () => {
      await p.metering?.(engine!);
      return {};
    },
  };
  const host = {
    holder: "host:one",
    openSession: scriptedProvider({ script: (i: { resumed?: unknown }) => (i.resumed && p.script2 ? p.script2 : p.script) as never }).openSession,
    now: () => h.clock.t,
    space: "spc_test",
    invoke: p.invoke ?? (async () => ({ ok: true, status: 200, body: {} })),
    call: async (cap: string, input: unknown) => {
      if (cap === "engine.spend.agent_gate") return {}; // no limit is used up
      if (cap === "engine.turn.record") {
        await p.recording?.();
        return handlers[cap]!(h.server as never, input as never);
      }
      const answer = answers[cap];
      if (!answer) throw new Error(`unexpected ${cap}`);
      return answer(input as never);
    },
    postAs: async () => ({}),
  } as unknown as EngineHostSeam;
  hostSeams.setEngineHost(host);
  const running = (engine = (await ensureRuntime(h.ctx))!);
  const open = async (): Promise<void> =>
    running.openThread({
      id: THREAD.threadId,
      kind: "chat",
      starter: "usr_dana",
      agents: [{ id: "agt_intake", mode: "lead" }],
    } as never);
  await onRoutineRun(h.ctx, host as never, running, open, {
    payload: {
      agentId: ROUTINE.agentId,
      routineId: ROUTINE.routineId,
      runId: "run_1",
      ownerId: "usr_dana",
      requestedBy: "watch:msg_1",
    },
  });
  return { ended, dropped, engine: running, ctx: h.ctx, host: host as unknown as RoutineHost };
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
