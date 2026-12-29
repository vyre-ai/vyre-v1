// An answer nothing holds and nothing will finish is closed as cut off; anything that may still finish is left alone.
import test from "node:test";
import assert from "node:assert/strict";
import { turnEnqueue, turnStart, turnsRunning } from "../handlers/extra/turns.ts";
import { asServer, assertEventsConform, harness } from "../fixtures/harness.ts";
import { bindEngine, ensure, sqlWaits } from "../projections.ts";
import { gateResumeConsumers } from "../handlers/gate-resume.ts";
import { takeHeldNotes } from "../held-notes.ts";
import { closeLostTurns, LOOK_AGAIN_MS } from "../lost-turns.ts";
import { extraHandlers as H } from "../handlers/extra/index.ts";

function world() {
  const clock = { t: 1_760_000_000_000 };
  const h = harness({ clock });
  ensure(h.ctx.db);
  const start = (threadId: string): string => {
    const { qseq } = turnEnqueue(h.ctx as never, {
      threadId,
      agentId: "agt_a",
      kind: "message",
      messageId: "msg_1",
      from: "usr_dana",
    });
    return turnStart(h.ctx as never, {
      threadId,
      agentId: "agt_a",
      qseq,
      placement: "host",
      engine: "claude_code",
      model: "m",
    }).turn.turnId;
  };
  const hold = (threadId: string): void => {
    h.db.run(
      "INSERT OR REPLACE INTO engine_thread_lease (thread_id, holder, expires_at, turn_id) VALUES (?, \u0027host:a\u0027, ?, NULL)",
      threadId,
      clock.t + 20_000,
    );
  };
  const queueDone = (threadId: string): void => {
    h.db.run("UPDATE engine_thread_queue SET state = \u0027done\u0027 WHERE thread_id = ?", threadId);
  };
  const state = (turnId: string): string =>
    String((h.db.all("SELECT state FROM engine_turns WHERE turn_id = ?", turnId)[0] as { state: string }).state);
  /** The answer asked a person something, or waits for a yes, and stands parked on it. */
  const parks = (turnId: string, threadId: string): ReturnType<typeof sqlWaits> => {
    const waits = sqlWaits(h.ctx.db);
    waits.put({
      taskId: `blk_${turnId}`,
      threadId,
      turnId,
      agentId: "agt_a",
      callId: "c1",
      toolName: "ask_question",
      asker: "usr_dana",
      runId: null,
      at: clock.t,
      resolution: null,
      wakeQseq: null,
    });
    h.db.run("UPDATE engine_turns SET state = 'waiting' WHERE turn_id = ?", turnId);
    return waits;
  };
  const seen = new Map<string, number>();
  const sweep = (): number => closeLostTurns(h.ctx as never, seen);
  return { h, clock, start, hold, parks, queueDone, state, sweep };
}

test("an answer nothing holds and nothing will finish is closed as cut off, on the second look", () => {
  const w = world();
  const id = w.start("thr_old");
  w.queueDone("thr_old");
  w.clock.t += 40 * 86_400_000;
  assert.equal(w.sweep(), 0, "one look is not enough");
  w.clock.t += LOOK_AGAIN_MS;
  assert.equal(w.sweep(), 1);
  assert.equal(w.state(id), "failed");
  const row = w.h.db.all("SELECT error, ended_at, started_at FROM engine_turns WHERE turn_id = ?", id)[0] as {
    error: string;
    ended_at: number;
    started_at: number;
  };
  assert.match(row.error, /cut off/);
  assert.equal(row.ended_at, row.started_at, "no weeks of work are invented");
  // the working signs are cleared, and no goal is told of a failure (that would ask its lead again, which costs money)
  assert.deepEqual(
    w.h.emitted
      .filter((e) => e.name.startsWith("turn.") && e.name !== "turn.started" && e.name !== "turn.queued")
      .map((e) => e.name),
    ["turn.cancelled"],
  );
  assert.deepEqual(assertEventsConform(w.h), []);
  assert.equal(w.sweep(), 0, "twice is the same as once");
});

test("a held chat, work the engine still owes, and a wait for a person are left alone", () => {
  const w = world();
  const held = w.start("thr_held");
  w.queueDone("thr_held");
  const owed = w.start("thr_owed"); // its queue row still says running: recovery starts it again
  const waiting = w.start("thr_wait");
  w.parks(waiting, "thr_wait"); // nobody answered yet
  w.queueDone("thr_wait");
  for (let i = 0; i < 3; i++) {
    w.hold("thr_held");
    assert.equal(w.sweep(), 0);
    w.clock.t += LOOK_AGAIN_MS;
  }
  assert.deepEqual([w.state(held), w.state(owed), w.state(waiting)], ["running", "running", "waiting"]);
});

test("work that went back in line or is paused is not cut off", () => {
  for (const queue of ["queued", "paused"]) {
    const w = world();
    const id = w.start("thr_line");
    w.h.db.run("UPDATE engine_thread_queue SET state = ? WHERE thread_id = ?", queue, "thr_line");
    w.sweep();
    w.clock.t += LOOK_AGAIN_MS;
    assert.equal(w.sweep(), 0, queue);
    assert.equal(w.state(id), "running", queue);
  }
});

test("an answer held again between the two looks starts over", () => {
  const w = world();
  w.start("thr_x");
  w.queueDone("thr_x");
  w.sweep();
  w.clock.t += LOOK_AGAIN_MS;
  w.hold("thr_x");
  assert.equal(w.sweep(), 0);
  w.clock.t += 60_000; // the hold has run out
  assert.equal(w.sweep(), 0, "a first look again");
});

test("what runs on a computer lists only answers somebody is working on", () => {
  const w = world();
  w.start("thr_dead");
  const live = w.start("thr_live");
  w.hold("thr_live");
  w.start("thr_stale");
  w.hold("thr_stale");
  w.queueDone("thr_stale");
  assert.deepEqual(
    turnsRunning({ ...w.h.ctx, depth: 1, principal: { kind: "system", id: "system" } } as never, {}).turns.map(
      (t) => t.turnId,
    ),
    [live],
  );
});

test("what runs now carries the chat, and an answer that waits for a yes only when asked for", () => {
  const w = world();
  const live = w.start("thr_live");
  w.hold("thr_live");
  const asks = w.start("thr_asks");
  H["engine.turn.wait"](asServer(w.h.ctx), { turnId: asks, taskId: "tsk_1" });
  const clockwait = w.start("thr_later");
  H["engine.turn.wait"](asServer(w.h.ctx), { turnId: clockwait, until: w.clock.t + 60_000 });
  const ask = (input: { waiting?: boolean }) => turnsRunning({ ...w.h.ctx, depth: 1, principal: { kind: "system", id: "system" } } as never, input).turns;
  assert.deepEqual(ask({}).map((t) => [t.turnId, t.threadId, t.waiting]), [[live, "thr_live", undefined]]);
  assert.deepEqual(
    ask({ waiting: true }).map((t) => [t.turnId, t.waiting]).sort(),
    [[live, undefined], [asks, true]].sort(),
    "a wait for a time is not a wait for a person",
  );
});

const YES = { approved: true, result: { ok: true, content: {} } };
const ends = (w: ReturnType<typeof world>): string[] =>
  w.h.emitted.map((e) => e.name).filter((n) => ["turn.completed", "turn.failed", "turn.cancelled"].includes(n));

test("a question that was answered before a restart: its turn is closed as finished, once, and the agent stops reading as working", () => {
  const w = world();
  const id = w.start("thr_q");
  w.queueDone("thr_q");
  const asked = w.clock.t;
  const waits = w.parks(id, "thr_q");
  w.sweep();
  w.clock.t += 86_400_000;
  assert.equal(w.sweep(), 0, "a person may take days to answer");
  waits.resolve(`blk_${id}`, YES, -1);
  assert.equal(w.sweep(), 0, "one look is not enough");
  w.clock.t += LOOK_AGAIN_MS;
  assert.equal(w.sweep(), 1);
  assert.equal(w.state(id), "completed");
  const row = w.h.db.all("SELECT ended_at, error FROM engine_turns WHERE turn_id = ?", id)[0] as { ended_at: number; error: unknown };
  assert.deepEqual(row, { ended_at: asked, error: null }, "it worked until it asked, and nothing went wrong");
  assert.deepEqual(ends(w), ["turn.cancelled"], "the sign is cleared; no paused routine starts on it and no goal hears of a failure");
  assert.deepEqual(assertEventsConform(w.h), []);
  w.clock.t += LOOK_AGAIN_MS;
  assert.equal(w.sweep(), 0);
});

test("a yes whose wake still stands in line is left alone; once the wake is over, the parked turn is closed", () => {
  for (const state of ["queued", "running", "stopping", "paused"]) {
    const w = world();
    const id = w.start("thr_y");
    w.queueDone("thr_y");
    const waits = w.parks(id, "thr_y");
    const { qseq } = turnEnqueue(w.h.ctx as never, { threadId: "thr_y", agentId: "agt_a", kind: "wake", from: "usr_dana" });
    waits.resolve(`blk_${id}`, YES, qseq);
    w.h.db.run("UPDATE engine_thread_queue SET state = ? WHERE qseq = ? AND thread_id = ?", state, qseq, "thr_y");
    w.sweep();
    w.clock.t += LOOK_AGAIN_MS;
    assert.equal(w.sweep(), 0, state);
    assert.equal(w.state(id), "waiting", state);
    // the wake ran on a server that did not know the turn: it took the wait with it and left the row
    waits.remove(`blk_${id}`);
    w.queueDone("thr_y");
    w.sweep();
    w.clock.t += LOOK_AGAIN_MS;
    assert.equal(w.sweep(), 1, state);
    assert.equal(w.state(id), "completed", state);
  }
});

test("a turn another engine parked on a task, an answer or a time is not closed here", () => {
  const w = world();
  const id = w.start("thr_cli");
  w.queueDone("thr_cli");
  H["engine.turn.wait"](asServer(w.h.ctx), { turnId: id, blockId: "blk_x" });
  w.sweep();
  w.clock.t += LOOK_AGAIN_MS;
  assert.equal(w.sweep(), 0);
  assert.equal(w.state(id), "waiting");
});

test("an answer that comes while the engine is not up yet is kept, and the turn is closed", async () => {
  const w = world();
  const id = w.start("thr_early");
  w.queueDone("thr_early");
  w.parks(id, "thr_early");
  bindEngine(null);
  const got = await gateResumeConsumers["engine.question_release"].run(w.h.ctx as never, { name: "block.answered", payload: { blockId: `blk_${id}` } });
  assert.deepEqual(got, { released: true });
  w.sweep();
  w.clock.t += LOOK_AGAIN_MS;
  assert.equal(w.sweep(), 1);
  assert.equal(w.state(id), "completed");
});

test("a question card a person put away leaves a note for the agent's next turn and queues nothing", async () => {
  const w = world();
  const queued = (): number => w.h.db.all("SELECT qseq FROM engine_thread_queue").length;
  await gateResumeConsumers["engine.question_release"].run(w.h.ctx as never, { name: "block.withdrawn", payload: { threadId: "thr_away", blockId: "blk_away", agentId: "agt_a", note: "A person put away what you asked here." } });
  assert.equal(queued(), 0, "nothing wakes the agent");
  assert.ok(takeHeldNotes("thr_away", "agt_a").join(" ").includes("put away what you asked"));
});
