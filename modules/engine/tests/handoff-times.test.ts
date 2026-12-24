// How far a message is for the agent it is for (DESIGN-AGENTS-2.0 part 4): delivered, seen, picked up, done. The times are set by what the engine did with the row, never by what an agent says, and the first
// time counts: a turn that runs again after a restart does not make a message look newer than it is.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/harness.ts";
import { sqlQueue } from "../projections.ts";

const T = "thr_handoff";
function world() {
  const h = harness();
  let t = 1_000;
  const q = sqlQueue(h.ctx.db, () => t);
  const put = (messageId: string): number =>
    q.enqueue({
      threadId: T,
      kind: "message",
      messageId,
      agentId: "agt_dex",
      from: "usr_dana",
      priority: 0,
      enqueuedAt: t,
      routine: false,
      steer: false,
    }).qseq;
  const times = (qseq: number): unknown => {
    const r = h.ctx.db.all(
      "SELECT enqueued_at AS delivered, seen_at AS seen, picked_at AS picked, done_at AS done FROM engine_thread_queue WHERE thread_id = ? AND qseq = ?",
      T,
      qseq,
    )[0] as Record<string, unknown>;
    return [r["delivered"], r["seen"], r["picked"], r["done"]];
  };
  return { q, put, times, at: (n: number) => void (t = n) };
}

test("a message is delivered, then seen, then picked up, then done, each with its own time", () => {
  const w = world();
  const n = w.put("msg_a");
  assert.deepEqual(w.times(n), [1_000, null, null, null]);
  w.at(2_000);
  w.q.dequeue(T);
  assert.deepEqual(w.times(n), [1_000, 2_000, null, null]);
  w.at(3_000);
  w.q.touch(T, n);
  assert.deepEqual(w.times(n), [1_000, 2_000, 3_000, null]);
  w.at(4_000);
  w.q.setState(T, n, "done");
  assert.deepEqual(w.times(n), [1_000, 2_000, 3_000, 4_000]);
});

test("a turn that starts again after a restart keeps the first times", () => {
  const w = world();
  const n = w.put("msg_a");
  w.at(2_000);
  w.q.dequeue(T);
  w.q.setState(T, n, "queued");
  w.at(9_000);
  w.q.dequeue(T);
  assert.deepEqual(w.times(n), [1_000, 2_000, null, null]);
});

test("a message taken into a turn that already runs is seen and picked up at that moment", () => {
  const w = world();
  const n = w.put("msg_a");
  w.at(2_000);
  w.q.setState(T, n, "consumed");
  assert.deepEqual(w.times(n), [1_000, 2_000, 2_000, null]);
});

test("a message that was dropped before anyone read it is not shown as seen", () => {
  const w = world();
  const n = w.put("msg_a");
  w.at(2_000);
  w.q.setState(T, n, "cancelled");
  assert.deepEqual(w.times(n), [1_000, null, null, null]);
});
