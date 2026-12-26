// An answer nothing holds and nothing will finish is closed as cut off; anything that may still finish is left alone.
import test from "node:test";
import assert from "node:assert/strict";
import { turnEnqueue, turnStart, turnsRunning } from "../handlers/extra/turns.ts";
import { asServer, assertEventsConform, harness } from "../fixtures/harness.ts";
import { ensure } from "../projections.ts";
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
  const seen = new Map<string, number>();
  const sweep = (): number => closeLostTurns(h.ctx as never, seen);
  return { h, clock, start, hold, queueDone, state, sweep };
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
  assertEventsConform(w.h);
  assert.equal(w.sweep(), 0, "twice is the same as once");
});

test("a held chat, work the engine still owes, and a wait for a person are left alone", () => {
  const w = world();
  const held = w.start("thr_held");
  w.queueDone("thr_held");
  const owed = w.start("thr_owed"); // its queue row still says running: recovery starts it again
  const waiting = w.start("thr_wait");
  w.h.db.run("UPDATE engine_turns SET state = \u0027waiting\u0027 WHERE turn_id = ?", waiting);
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
