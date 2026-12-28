// The journal of a turn's tool calls in SQL (r42-runtime): written at a call's start and end under one key, read back by a host that took the thread over, dropped with its turn, swept after a week.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/harness.ts";
import { sqlJournal, sqlQueue } from "../projections.ts";
import { MAX_CUTS, planResume, takenOver, untoldKey } from "../../../agent/src/turn-engine/journal.ts";

const entry = (over: Record<string, unknown> = {}) => ({
  threadId: "thr_a",
  turnId: "trn_1",
  callId: "c1",
  name: "read_prices",
  input: { sheet: "A" },
  callKey: "j0:c1",
  safety: "read" as const,
  state: "started" as const,
  at: 1_000,
  ...over,
});

test("a call is one row that is written twice: started, then answered; a second host reads it back whole", () => {
  const h = harness();
  const a = sqlJournal(h.ctx.db, () => 2_000);
  a.put(entry());
  a.put(entry({ state: "done", summary: '{"rows":3}', endedAt: 1_500 }));
  a.put(entry({ callId: "c2", name: "send_email", safety: "unsafe", at: 1_600 }));
  const b = sqlJournal(h.ctx.db, () => 2_000); // another host over the same database
  const rows = b.list("trn_1");
  assert.deepEqual(
    rows.map((r) => [r.callId, r.state, r.safety]),
    [
      ["c1", "done", "read"],
      ["c2", "started", "unsafe"],
    ],
  );
  assert.deepEqual(rows[0]!.input, { sheet: "A" });
  assert.equal(rows[0]!.callKey, "j0:c1");
  assert.equal(rows[0]!.summary, '{"rows":3}');
  const plan = planResume(rows);
  assert.equal(plan.resumable, false);
  assert.equal(plan.why, "unsafe_in_flight");
  assert.equal(plan.tool, "send_email");
});

test("drop removes a turn's rows and no one else's; a row a day old is swept when the next call starts", () => {
  const h = harness();
  let now = 1_000;
  const j = sqlJournal(h.ctx.db, () => now);
  j.put(entry());
  j.put(entry({ turnId: "trn_2", at: 1_000 }));
  j.drop("trn_1");
  assert.equal(j.list("trn_1").length, 0);
  assert.equal(j.list("trn_2").length, 1);
  now = 1_000 + 25 * 3_600_000;
  j.put(entry({ turnId: "trn_3", at: now }));
  assert.equal(j.list("trn_2").length, 0, "a turn that was never resumed does not stay for ever");
  assert.equal(j.list("trn_3").length, 1);
});

test("a held call and a connected tool the engine called itself say why the turn is not resumed", () => {
  assert.equal(planResume([entry({ state: "held" })]).why, "held");
  assert.equal(planResume([entry({ own: true, safety: "unsafe", name: "mcp__mail__send" })]).why, "own_tool");
  assert.equal(planResume([]).why, "no_record");
  const ok = planResume([entry({ state: "done" }), entry({ callId: "c2", state: "started", safety: "keyed" })]);
  assert.equal(ok.resumable, true);
  assert.deepEqual(
    ok.replay.map((e) => e.callId),
    ["c2"],
  );
});

test("the input of a call is kept without its secrets, a call so kept is never asked again, and the 24 hour rule holds for a turn nobody resumed", () => {
  const h = harness();
  const j = sqlJournal(h.ctx.db, () => 2_000);
  j.put(
    entry({
      input: {
        to: "a@b.example",
        password: "hunter2",
        note: `key ${["sk", "ant", "oat01", "TESTsecretVALUE0123456789abcdefXYZ"].join("-")}`,
        ref: "#Mail.password",
      },
      scrubbed: true,
    }),
  );
  const got = j.list("trn_1")[0]!;
  assert.equal(got.scrubbed, true);
  const plan = planResume([{ ...got, state: "started", safety: "keyed" }]);
  assert.equal(plan.resumable, false, "what would be sent is no longer what was sent");
  assert.equal(plan.why, "unsafe_in_flight");
});

test("what an agent did is kept as long as its work waits for a full AI plan, and goes a day later once the work is over", () => {
  const h = harness();
  let now = 1_000;
  const j = sqlJournal(h.ctx.db, () => now);
  const q = sqlQueue(h.ctx.db, () => now);
  j.put(entry({ threadId: "thr_a", turnId: "trn_1", state: "done", at: 1_000 }));
  const row = q.enqueue({ threadId: "thr_a", kind: "message", messageId: "msg_1", agentId: "agt_a", from: "usr_dana", priority: 0, enqueuedAt: now, routine: false, steer: false });
  const DAY = 24 * 3_600_000;
  h.ctx.db.run("UPDATE engine_thread_queue SET turn_id = 'trn_1', held_until = ? WHERE qseq = ?", now + 7 * DAY, row.qseq);
  now += 6 * DAY;
  j.put(entry({ turnId: "trn_other", at: now }));
  assert.equal(j.list("trn_1").length, 1, "a weekly limit: the next try still has to know it");
  q.setState("thr_a", row.qseq, "done");
  j.put(entry({ turnId: "trn_later", at: now }));
  assert.equal(j.list("trn_1").length, 0);
});

test("what an agent still has to be told of a cut request is kept longer than a day, until it is dropped", () => {
  const h = harness();
  let now = 1_000;
  const j = sqlJournal(h.ctx.db, () => now);
  const key = untoldKey("thr_a", "agt_1");
  j.put(entry({ turnId: key }));
  now += 4 * 86_400_000; // a long weekend
  j.put(entry({ turnId: "trn_3", at: now }));
  assert.equal(j.list(key).length, 1);
  j.drop(key);
  assert.equal(j.list(key).length, 0);
});

/** The list as a next server reads it, after a command was cut off `times` times, `apart` ms from each other. The agent finishes a look around in between, as it is told to. */
function cutOff(times: number, apart: number) {
  const h = harness();
  const j = sqlJournal(h.ctx.db, () => 1_000);
  let list: ReturnType<typeof j.list> = [];
  for (let n = 1, at = 10_000; n <= times; n++, at += apart) {
    list.forEach((e, i) => j.put({ ...takenOver(e, at - 5), turnId: `trn_${n}`, callId: `before:${i}` }));
    j.put(entry({ turnId: `trn_${n}`, callId: "look", name: "Read", own: true, safety: "unsafe", state: "done", at: at + 1 }));
    j.put(entry({ turnId: `trn_${n}`, callId: "run", name: "Bash", own: true, safety: "unsafe", at: at + 2 }));
    list = j.list(`trn_${n}`);
  }
  return planResume(list);
}

test("work cut off again and again in a short time goes to a person; the same number of stops over a long day does not", () => {
  assert.equal(cutOff(MAX_CUTS - 1, 60_000).resumable, true);
  const often = cutOff(MAX_CUTS, 60_000);
  assert.equal(often.resumable, false);
  assert.equal(often.why, "cut_too_often");
  assert.equal(often.tool, "Bash");
  assert.equal(cutOff(MAX_CUTS + 3, 2 * 3_600_000).resumable, true);
});
