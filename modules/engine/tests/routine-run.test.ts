// A routine's run makes its agent act, and ends with the agent's turn (owner report, rc.16). A schedule or Run Now wakes the agent in the routine's chat; a watcher wakes it in the thread the new
// message came in, with that message in its input; each run is acted on once; the turn's end finishes the run (succeeded, failed or stopped) with the turn named on its step log.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/harness.ts";
import { finishRoutineRun, onRoutineRun, onRoutineRunStopped, runStatusOf, settleRoutineRuns } from "../handlers/routine-run.ts";
import { ensure } from "../projections.ts";
import { ensureExtra } from "../handlers/extra/schema.ts";
import { takeHeldNotes } from "../held-notes.ts";
import type { TurnEngine } from "../../../agent/src/turn-engine/engine.ts";

const OWNER = "usr_dana";
const ROUTINE = {
  routineId: "rtn_watch1",
  agentId: "agt_greeter",
  title: "Greet new leads",
  prompt: "Say hello and ask for their phone number.",
};

function world(answers: Record<string, (input: Record<string, unknown>, as?: string) => unknown> = {}) {
  const calls: Array<{ cap: string; input: Record<string, unknown>; as?: string }> = [];
  const host = {
    async call(cap: string, input: unknown, as?: string) {
      calls.push({ cap, input: input as Record<string, unknown>, ...(as ? { as } : {}) });
      const f = answers[cap];
      if (!f) throw new Error(`${cap} is not available`);
      return f(input as Record<string, unknown>, as);
    },
  };
  const woken: Array<{ threadId: string; agentId: string; o?: unknown }> = [];
  const engaged: Array<{ threadId: string; id: string }> = [];
  let q = 0;
  const engine = {
    wake: (threadId: string, agentId: string, o?: unknown) => {
      woken.push({ threadId, agentId, o });
      return ++q;
    },
    engage: (threadId: string, a: { id: string }) => {
      engaged.push({ threadId, id: a.id });
    },
  } as unknown as TurnEngine;
  const opened: Array<{ threadId: string; person: string }> = [];
  return {
    host,
    calls,
    engine,
    woken,
    engaged,
    opened,
    open: async (threadId: string, person: string) => {
      opened.push({ threadId, person });
    },
  };
}

const base = {
  "gate.text.outside": () => ({ outside: [] }),
  "host.hook.call.agents.routine_set_in": () => ({}),
  "agents.routines.list": () => ({ routines: [ROUTINE] }),
  "runs.get": () => ({
    run: { id: "run_w1", trigger: { messageId: "msg_lead1", threadId: "thr_intake", channelId: "chn_intake" } },
  }),
  "chat.message.get": () => ({
    message: { body: "Hi, I was in a car accident last week.", author: { id: "usr_pat" } },
  }),
  "access.principals.get": () => ({ principal: { name: "Pat Lee" } }),
  "channels.get": () => ({ channel: { name: "intake", mainThreadId: "thr_intake" } }),
  "runs.record_step": () => ({ ok: true }),
  "runs.finish": () => ({ run: {} }),
};

test("a watcher's run wakes its agent in the thread the message came in, with that message in its input, once", async () => {
  const h = harness();
  const w = world(base);
  const event = {
    payload: {
      agentId: ROUTINE.agentId,
      routineId: ROUTINE.routineId,
      runId: "run_w1",
      ownerId: OWNER,
      requestedBy: "watch:msg_lead1",
    },
  };
  assert.deepEqual(await onRoutineRun(h.ctx, w.host, w.engine, w.open, event), ["run_w1"]);
  assert.deepEqual(w.opened, [{ threadId: "thr_intake", person: OWNER }], "opened as the person who set the watcher");
  assert.deepEqual(
    w.engaged,
    [{ threadId: "thr_intake", id: ROUTINE.agentId }],
    "the agent answers there even when it is not in the channel",
  );
  assert.deepEqual(
    w.woken,
    [{ threadId: "thr_intake", agentId: ROUTINE.agentId, o: { about: "run:run_w1", routine: true, from: OWNER, word: undefined } }],
    "a routine's turn, for its owner",
  );
  const notes = takeHeldNotes("thr_intake", ROUTINE.agentId);
  assert.equal(notes.length, 1);
  assert.match(notes[0]!, /Greet new leads/);
  assert.match(notes[0]!, /"#intake" from "Pat Lee"/);
  assert.match(notes[0]!, /^ {2}\| Hi, I was in a car accident last week\.$/m, "the triggering message is in the input");
  assert.match(notes[0]!, /ask for their phone number/);
  assert.ok(!w.calls.some((c) => c.cap === "chat.post"), "nothing is posted in anyone's name");
  assert.deepEqual(
    await onRoutineRun(h.ctx, w.host, w.engine, w.open, event),
    [],
    "the same run read again is not acted on twice",
  );
  assert.equal(w.woken.length, 1);
});

test("a schedule's run wakes the agent in the routine's own chat, made once and kept", async () => {
  const h = harness();
  const w = world({
    ...base,
    "chat.start": () => ({ thread: { threadId: "thr_routinechat" } }),
    "threads.get": () => ({ thread: { threadId: "thr_routinechat" } }),
  });
  const ev = (runId: string) => ({
    payload: { agentId: ROUTINE.agentId, routineId: ROUTINE.routineId, runId, ownerId: OWNER, requestedBy: "schedule" },
  });
  await onRoutineRun(h.ctx, w.host, w.engine, w.open, ev("run_s1"));
  await onRoutineRun(h.ctx, w.host, w.engine, w.open, ev("run_s2"));
  assert.equal(w.calls.filter((c) => c.cap === "chat.start").length, 1, "one chat for the routine");
  assert.deepEqual(
    w.woken.map((x) => x.threadId),
    ["thr_routinechat", "thr_routinechat"],
  );
  assert.match(takeHeldNotes("thr_routinechat", ROUTINE.agentId)[0]!, /is due now/);
});

test("the turn's end finishes the run the way the turn went, with the turn named on its step log; a turn no run woke is left alone", async () => {
  const h = harness();
  ensure(h.ctx.db);
  const w = world(base);
  await onRoutineRun(h.ctx, w.host, w.engine, w.open, {
    payload: {
      agentId: ROUTINE.agentId,
      routineId: ROUTINE.routineId,
      runId: "run_w1",
      ownerId: OWNER,
      requestedBy: "watch:msg_lead1",
    },
  });
  w.calls.length = 0;
  assert.equal(
    await finishRoutineRun(
      h.ctx,
      w.host,
      { type: "turn.completed", turnId: "trn_other", threadId: "thr_intake" },
      () => 99,
    ),
    null,
    "another turn in the thread",
  );
  assert.equal(
    await finishRoutineRun(h.ctx, w.host, { type: "turn.completed", turnId: "trn_1", threadId: "thr_intake" }, () => 1),
    "run_w1",
  );
  assert.deepEqual(
    w.calls.map((c) => [c.cap, c.input]),
    [
      [
        "runs.record_step",
        { runId: "run_w1", step: "agent turn", attempt: 1, state: "succeeded", outputRef: "turn:trn_1" },
      ],
      ["runs.finish", { runId: "run_w1", status: "succeeded", summary: "The agent answered" }],
    ],
  );
  assert.equal(
    await finishRoutineRun(h.ctx, w.host, { type: "turn.completed", turnId: "trn_1", threadId: "thr_intake" }, () => 1),
    null,
    "finished once",
  );
  assert.deepEqual(
    [runStatusOf("turn.completed"), runStatusOf("turn.failed"), runStatusOf("turn.cancelled")],
    ["succeeded", "failed", "stopped"],
  );
  // a failed turn fails its run with what went wrong
  await onRoutineRun(h.ctx, w.host, w.engine, w.open, {
    payload: {
      agentId: ROUTINE.agentId,
      routineId: ROUTINE.routineId,
      runId: "run_w2",
      ownerId: OWNER,
      requestedBy: "watch:msg_lead1",
    },
  });
  w.calls.length = 0;
  await finishRoutineRun(
    h.ctx,
    w.host,
    { type: "turn.failed", turnId: "trn_2", threadId: "thr_intake", code: "no_account", message: "No AI account" },
    () => 2,
  );
  assert.deepEqual(w.calls.find((c) => c.cap === "runs.finish")!.input, {
    runId: "run_w2",
    status: "failed",
    error: { code: "no_account", message: "No AI account", step: "agent turn" },
  });
});

test("a routine's Run stopped by its owner stops the turn it woke (queued or running), once; a Run whose turn already ended is left alone", async () => {
  const { onRoutineRunStopped } = await import("../handlers/routine-run.ts");
  const h = harness();
  const w = world(base);
  const stopped: Array<[string, number, string]> = [];
  (w.engine as unknown as { stopTurn: (t: string, q: number, why: string) => Promise<string | null> }).stopTurn =
    async (t, q, why) => {
      stopped.push([t, q, why]);
      return "running";
    };
  await onRoutineRun(h.ctx, w.host, w.engine, w.open, {
    payload: {
      agentId: ROUTINE.agentId,
      routineId: ROUTINE.routineId,
      runId: "run_w1",
      ownerId: OWNER,
      requestedBy: "watch:msg_lead1",
    },
  });
  assert.deepEqual(await onRoutineRunStopped(h.ctx, w.engine, w.open, "run_w1"), ["run_w1"]);
  assert.deepEqual(stopped, [["thr_intake", 1, "stop"]]);
  assert.deepEqual(
    w.opened.at(-1),
    { threadId: "thr_intake", person: OWNER },
    "opened as the run's owner on this host first",
  );
  assert.deepEqual(await onRoutineRunStopped(h.ctx, w.engine, w.open, "run_w1"), [], "once");
  assert.deepEqual(await onRoutineRunStopped(h.ctx, w.engine, w.open, "run_unknown"), []);
});

const due = {
  payload: { agentId: ROUTINE.agentId, routineId: ROUTINE.routineId, runId: "run_w1", ownerId: OWNER, requestedBy: "watch:msg_lead1" },
};

test("a start that is cut off before the agent was woken is done again, whole, and the agent is told once", async () => {
  const h = harness();
  const w = world(base);
  const wake = w.engine.wake;
  let broken = true;
  (w.engine as unknown as { wake: (...a: unknown[]) => number }).wake = (...a) => {
    if (broken) throw new Error("the server stops here");
    return (wake as (...x: unknown[]) => number)(...a);
  };
  await assert.rejects(onRoutineRun(h.ctx, w.host, w.engine, w.open, due), /stops here/);
  broken = false;
  assert.deepEqual(await onRoutineRun(h.ctx, w.host, w.engine, w.open, due), ["run_w1"], "the day's work is not lost");
  assert.equal(w.woken.length, 1);
  takeHeldNotes("thr_intake", ROUTINE.agentId);
});

test("a chat that can not be opened now leaves the run to be started at the next try", async () => {
  const h = harness();
  const w = world(base);
  await assert.rejects(
    onRoutineRun(h.ctx, w.host, w.engine, async () => { throw new Error("not now"); }, due),
    /not now/,
  );
  assert.deepEqual(await onRoutineRun(h.ctx, w.host, w.engine, w.open, due), ["run_w1"]);
  assert.equal(takeHeldNotes("thr_intake", ROUTINE.agentId).length, 1, "told once");
});

/** The queue row of the turn a run woke, and the turn itself, as a stopped server left them. */
function leftOver(h: ReturnType<typeof harness>, row: string, turn?: string): void {
  ensure(h.ctx.db);
  ensureExtra(h.ctx.db);
  h.ctx.db.run(
    "INSERT INTO engine_thread_queue (thread_id, qseq, kind, agent_id, from_principal, priority, state, enqueued_at, routine, steer) VALUES (?, 1, 'wake', ?, ?, 0, ?, ?, 1, 0)",
    "thr_intake", ROUTINE.agentId, OWNER, row, h.ctx.now(),
  );
  if (turn)
    h.ctx.db.run(
      "INSERT INTO engine_turns (turn_id, thread_id, agent_id, asker, engine, model, placement, state, trace_id, qseq, started_at, tokens_in, tokens_out, cost_micros) VALUES (?, ?, ?, ?, 'e', 'm', 'server', ?, 't', 1, ?, 0, 0, 0)",
      "trn_1", "thr_intake", ROUTINE.agentId, OWNER, turn, h.ctx.now(),
    );
}
const finishes = (w: ReturnType<typeof world>) =>
  w.calls.filter((c) => c.cap === "runs.finish").map((c) => [c.input["runId"], c.input["status"]]);

for (const [row, turn, status] of [
  ["done", "completed", "succeeded"],
  ["done", "failed", "failed"],
  ["done", undefined, "failed"],
  ["cancelled", undefined, "stopped"],
] as const)
  test(`a turn that was over (${row}, ${turn ?? "no turn"}) when the server stopped: its run ends as ${status} at the next start, once`, async () => {
    const h = harness();
    const w = world(base);
    await onRoutineRun(h.ctx, w.host, w.engine, w.open, due);
    leftOver(h, row, turn);
    assert.deepEqual(await settleRoutineRuns(h.ctx, w.host), ["run_w1"]);
    assert.deepEqual(finishes(w), [["run_w1", status]]);
    assert.deepEqual(await settleRoutineRuns(h.ctx, w.host), []);
  });

test("a run whose turn still waits or runs is left alone at the next start", async () => {
  for (const row of ["queued", "running", "stopping", "paused"]) {
    const h = harness();
    const w = world(base);
    await onRoutineRun(h.ctx, w.host, w.engine, w.open, due);
    leftOver(h, row);
    assert.deepEqual(await settleRoutineRuns(h.ctx, w.host), [], row);
    assert.deepEqual(finishes(w), []);
  }
});

test("a run that could not be ended is ended at the next start; one that is over already is not asked about again", async () => {
  const h = harness();
  let answer: () => unknown = () => { throw new Error("the disk is full"); };
  const w = world({ ...base, "runs.finish": () => answer() });
  await onRoutineRun(h.ctx, w.host, w.engine, w.open, due);
  leftOver(h, "done", "completed");
  const ended = { type: "turn.completed", turnId: "trn_1", threadId: "thr_intake", qseq: 1 } as const;
  assert.equal(await finishRoutineRun(h.ctx, w.host, ended, () => 1), null);
  answer = () => { throw Object.assign(new Error("That run already stopped."), { details: { reason: "run_finished" } }); };
  assert.deepEqual(await settleRoutineRuns(h.ctx, w.host), [], "somebody else ended it");
  answer = () => ({ run: {} });
  assert.deepEqual(await settleRoutineRuns(h.ctx, w.host), [], "and that was the last word");
});

test("a Stop that is cut off half way is carried out when it is read again", async () => {
  const h = harness();
  const w = world(base);
  let broken = true;
  const stopped: string[] = [];
  (w.engine as unknown as { stopTurn: (t: string) => Promise<string> }).stopTurn = async (t) => {
    if (broken) throw new Error("the server stops here");
    stopped.push(t);
    return "running";
  };
  await onRoutineRun(h.ctx, w.host, w.engine, w.open, due);
  await assert.rejects(onRoutineRunStopped(h.ctx, w.engine, w.open, "run_w1"), /stops here/);
  broken = false;
  assert.deepEqual(await onRoutineRunStopped(h.ctx, w.engine, w.open, "run_w1"), ["run_w1"]);
  assert.deepEqual(stopped, ["thr_intake"]);
  assert.deepEqual(await onRoutineRunStopped(h.ctx, w.engine, w.open, "run_w1"), [], "once");
});

const WENT_WELL = { type: "turn.completed", turnId: "trn_1", threadId: "thr_intake", qseq: 1 } as const;
/** The engine notes on the work which try of it runs now. */
const began = (h: ReturnType<typeof harness>, turnId: string): void =>
  void h.ctx.db.run("UPDATE engine_thread_queue SET turn_id = ? WHERE thread_id = 'thr_intake' AND qseq = 1", turnId);
const rowIs = (h: ReturnType<typeof harness>, state: string): void =>
  void h.ctx.db.run("UPDATE engine_thread_queue SET state = ? WHERE thread_id = 'thr_intake'", state);

test("work that is over and has not said how it went is not ended by a message in its chat", async () => {
  const h = harness();
  const w = world(base);
  await onRoutineRun(h.ctx, w.host, w.engine, w.open, due);
  leftOver(h, "done", "running");
  began(h, "trn_1");
  assert.deepEqual(await settleRoutineRuns(h.ctx, w.host, "thr_intake"), []);
  assert.equal(await finishRoutineRun(h.ctx, w.host, { ...WENT_WELL, type: "turn.failed" }, () => 1), "run_w1");
  assert.deepEqual(finishes(w), [["run_w1", "failed"]]);
});

test("a first try that went well and was cut off before its answer was saved says nothing about the second try", async () => {
  for (const next of ["a message in the chat", "a start of the server"]) {
    const h = harness();
    const w = world(base);
    await onRoutineRun(h.ctx, w.host, w.engine, w.open, due);
    leftOver(h, "running", "running");
    began(h, "trn_1");
    assert.equal(await finishRoutineRun(h.ctx, w.host, WENT_WELL, () => 1), null);
    began(h, "trn_2"); // the server stopped, and the work is done again
    rowIs(h, "done"); // the second try failed, and has not said so yet
    if (next === "a message in the chat") {
      assert.deepEqual(await settleRoutineRuns(h.ctx, w.host, "thr_intake"), []);
      const failed = { ...WENT_WELL, type: "turn.failed", turnId: "trn_2" } as const;
      assert.equal(await finishRoutineRun(h.ctx, w.host, failed, () => 1), "run_w1");
    } else assert.deepEqual(await settleRoutineRuns(h.ctx, w.host), ["run_w1"]);
    assert.deepEqual(finishes(w), [["run_w1", "failed"]], next);
  }
});

test("a server that stops right after the answer was saved, and before the turn was written down: the run ends well at the next start", async () => {
  const h = harness();
  const w = world(base);
  await onRoutineRun(h.ctx, w.host, w.engine, w.open, due);
  leftOver(h, "running", "running");
  began(h, "trn_1");
  assert.equal(await finishRoutineRun(h.ctx, w.host, WENT_WELL, () => 1), null);
  rowIs(h, "done");
  assert.deepEqual(await settleRoutineRuns(h.ctx, w.host), ["run_w1"]);
  assert.deepEqual(finishes(w), [["run_w1", "succeeded"]]);
});

test("a run can still be stopped while its answer is being saved", async () => {
  const h = harness();
  const w = world(base);
  const stopped: string[] = [];
  (w.engine as unknown as { stopTurn: (t: string) => Promise<string> }).stopTurn = async (t) => {
    stopped.push(t);
    return "running";
  };
  await onRoutineRun(h.ctx, w.host, w.engine, w.open, due);
  leftOver(h, "running", "running");
  began(h, "trn_1");
  assert.equal(await finishRoutineRun(h.ctx, w.host, WENT_WELL, () => 1), null);
  assert.deepEqual(await onRoutineRunStopped(h.ctx, w.engine, w.open, "run_w1"), ["run_w1"]);
  assert.deepEqual(stopped, ["thr_intake"]);
});

test("a run is over when its answer is saved, not before: a server that stops in between does the work again", async () => {
  const h = harness();
  const w = world(base);
  await onRoutineRun(h.ctx, w.host, w.engine, w.open, due);
  leftOver(h, "running", "running");
  began(h, "trn_1");
  assert.equal(await finishRoutineRun(h.ctx, w.host, WENT_WELL, () => 1), null);
  assert.deepEqual(await settleRoutineRuns(h.ctx, w.host, "thr_intake"), []);
  assert.deepEqual(finishes(w), [], "the answer is not saved yet");
  h.ctx.db.run("UPDATE engine_thread_queue SET state = 'done' WHERE thread_id = 'thr_intake'");
  assert.deepEqual(await settleRoutineRuns(h.ctx, w.host, "thr_other"), [], "another chat's answer ends nothing here");
  assert.deepEqual(await settleRoutineRuns(h.ctx, w.host, "thr_intake"), ["run_w1"]);
  assert.deepEqual(await settleRoutineRuns(h.ctx, w.host, "thr_intake"), [], "once");
  assert.deepEqual(finishes(w), [["run_w1", "succeeded"]]);
});

test("the first start of a new Space, where no turn was ever saved: there is nothing to settle, and nothing fails", async () => {
  const h = harness();
  const w = world(base);
  assert.deepEqual(await settleRoutineRuns(h.ctx, w.host), []);
  assert.deepEqual(finishes(w), []);
});

test("a routine's failed Run says none of the program's words, live or when it is ended at the next start", async () => {
  const PRIVATE = "Could not read /home/agent/private/salary.txt: SECRETSECRET is what Olivia earns";
  const safe = { code: "engine.cli_error", message: "The AI program gave a reason that can not be shown here.", step: "agent turn" };
  const live = harness();
  const w = world(base);
  await onRoutineRun(live.ctx, w.host, w.engine, w.open, due);
  await finishRoutineRun(live.ctx, w.host, { ...WENT_WELL, type: "turn.failed", code: "engine.cli_error", message: PRIVATE }, () => 1);
  assert.deepEqual(w.calls.find((c) => c.cap === "runs.finish")!.input["error"], safe);

  const later = harness();
  const w2 = world(base);
  await onRoutineRun(later.ctx, w2.host, w2.engine, w2.open, due);
  leftOver(later, "done", "failed");
  later.ctx.db.run("UPDATE engine_turns SET error = ?", JSON.stringify({ code: "engine.cli_error", message: PRIVATE }));
  await settleRoutineRuns(later.ctx, w2.host);
  assert.deepEqual(w2.calls.find((c) => c.cap === "runs.finish")!.input["error"], safe);
});

test("a turn that was parked before a restart and then stopped ends its run as stopped, though the engine no longer remembers it", async () => {
  const h = harness();
  const w = world(base);
  await onRoutineRun(h.ctx, w.host, w.engine, w.open, due);
  leftOver(h, "done", "waiting");
  const stopped = { type: "turn.cancelled", turnId: "trn_1", threadId: "thr_intake" } as const;
  assert.equal(await finishRoutineRun(h.ctx, w.host, stopped, () => undefined), "run_w1");
  assert.deepEqual(finishes(w), [["run_w1", "stopped"]]);
});

test("an alarm written from outside words marks its chat before the agent wakes; a clean one does not", async () => {
  for (const outside of [true, false]) {
    const h = harness();
    const w = world({
      ...base,
      "gate.text.outside": () => ({ outside: outside ? [ROUTINE.routineId] : [] }),
      "gate.taint.mark": () => {
        assert.equal(w.woken.length, 0, "marked before the wake");
        return { ok: true };
      },
    });
    const event = { payload: { agentId: ROUTINE.agentId, routineId: ROUTINE.routineId, runId: "run_w1", ownerId: OWNER, requestedBy: "watch:msg_lead1" } };
    await onRoutineRun(h.ctx, w.host, w.engine, w.open, event);
    assert.deepEqual(
      w.calls.filter((c) => c.cap === "gate.taint.mark").map((c) => c.input),
      outside ? [{ threads: ["thr_intake"], source: "text:agents.routine.save" }] : [],
    );
    assert.equal(w.woken.length, 1);
  }
});

test("a chat where an agent's own timer went off, or an agent pressed Run now, is kept as such; a person's timer and a watcher are not", async () => {
  const own = async (routine: Record<string, unknown>, event: { requestedBy: string; byAgent?: unknown }): Promise<number> => {
    const h = harness();
    const w = world({ ...base, "agents.routines.list": () => ({ routines: [{ ...ROUTINE, channelId: "chn_intake", ...routine }] }) });
    const { requestedBy, ...rest } = event;
    const payload = { agentId: ROUTINE.agentId, routineId: ROUTINE.routineId, runId: "run_w1", ownerId: OWNER, requestedBy };
    assert.deepEqual(await onRoutineRun(h.ctx, w.host, w.engine, w.open, { payload, ...rest }), ["run_w1"]);
    return h.ctx.db.all("SELECT 1 AS x FROM engine_routine_own WHERE thread_id = 'thr_intake'").length;
  };
  const setBy = { kind: "agent", id: "agt_greeter" };
  assert.equal(await own({ setBy }, { requestedBy: "schedule" }), 1);
  assert.equal(await own({}, { requestedBy: OWNER, byAgent: { agentId: "agt_greeter" } }), 1);
  assert.equal(await own({}, { requestedBy: "schedule" }), 0);
  assert.equal(await own({ setBy }, { requestedBy: "watch:msg_lead1" }), 0);
});
