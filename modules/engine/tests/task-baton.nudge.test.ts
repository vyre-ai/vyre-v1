// No silent stops (work baton, item 5): a woken agent whose turn ends with the baton where it was is nudged once in the thread and woken again; a failed turn starts the clock without a nudge; after
// nudgeMinutes the task goes to a person in Needs you, once; a baton that moved, a task parked on a question, a turn a person stopped and a group member that did not take the task are not silent stops.
import test from "node:test";
import assert from "node:assert/strict";
import { DOER, MIN, OWNER, scene, task } from "./baton-scene.ts";
import { batonRow, onTurnEnded, sweepBaton } from "../handlers/task-baton.ts";

const nudges = (s: ReturnType<typeof scene>) =>
  s.sent.filter((c) => c.cap === "chat.post" && /Finish with exactly one baton call/.test(String(c.input.body)));

test("a turn that ends without a baton call is nudged once, and the agent is woken again", async () => {
  const s = scene(task());
  await s.wake();
  await s.settle();
  assert.equal(nudges(s).length, 1);
  assert.match(String(nudges(s)[0]!.input.body), /task_submit when the work is done, task_ask[^\n]*task_block/);
  assert.equal(nudges(s)[0]!.input.as, undefined, "the line is the server's, not a person's");
  assert.equal(s.provider.specs.length, 2, "woken once at the start and once after the nudge");
  const row = batonRow(s.h.ctx.db, "tsk_t1")!;
  assert.ok(row.nudgedAt !== undefined && row.turnEndedAt !== undefined);
  assert.equal(nudges(s).length, 1, "the second silent end is not nudged again");
});

test("the nudge names the tool of the seat: a reviewer is told to review", async () => {
  const s = scene(task({ state: "in_review", reviewer: { kind: "agent", id: DOER } }));
  await s.wake();
  await s.settle();
  assert.match(String(nudges(s)[0]!.input.body), /task_review: approve, or send_back with numbered fixes/);
});

test("a baton that moved during the turn is not a silent stop", async () => {
  const t = task();
  const s = scene(t);
  await s.wake();
  t.state = "in_review";
  t.reviewer = { kind: "person", id: "usr_boss" };
  await s.settle();
  assert.equal(nudges(s).length, 0);
  assert.equal(s.provider.specs.length, 1);
});

test("a task waiting on a question it asked is not a silent stop", async () => {
  // it is blocked by the question the turn itself asked, so it was not blocked when the turn began: a task that starts out blocked waits for task.ready instead
  const t = task();
  const s = scene(t);
  const finished = s.engine.subscribe((ev) => {
    if (ev.type === "turn.started") t.blocked = true;
  });
  await s.wake();
  await s.settle();
  finished();
  assert.equal(nudges(s).length, 0);
  assert.equal(batonRow(s.h.ctx.db, "tsk_t1")!.turnEndedAt, undefined);
});

test("a task that waits on another starts no turn and opens no thread until task.ready", async () => {
  const s = scene(task({ blocked: true }));
  assert.deepEqual(await s.wake(), []);
  // nothing was opened, so there is no thread for settle to wait on: the proof is that nothing ran
  assert.equal(s.provider.specs.length, 0);
  assert.equal(batonRow(s.h.ctx.db, "tsk_t1"), undefined);
  assert.equal(nudges(s).length, 0);
});

test("a failed turn is not nudged, and starts the clock", async () => {
  const s = scene(task(), { script: [{ type: "error", code: "provider.overloaded", message: "busy" }] });
  await s.wake();
  await s.settle();
  assert.equal(nudges(s).length, 0);
  assert.equal(s.provider.specs.length, 1);
  assert.ok(batonRow(s.h.ctx.db, "tsk_t1")!.turnEndedAt !== undefined);
});

test("a turn a person stopped starts nothing", async () => {
  const s = scene(task());
  await s.wake();
  await onTurnEnded(s.h.ctx, s.host, s.engine, { type: "turn.cancelled", threadId: "thr_t1", agentId: DOER });
  const row = batonRow(s.h.ctx.db, "tsk_t1")!;
  assert.ok(row.escalatedAt !== undefined, "nothing will be escalated for it");
  await s.settle();
  assert.deepEqual(await sweepBaton(s.h.ctx, s.host, s.engine), []);
});

test("a group member that did not take the task is not nudged; the one that took it is", async () => {
  const t = task({ assigned: { kind: "group", id: "grp_desk" } });
  const s = scene(t);
  assert.deepEqual(await s.wake(), [DOER, "agt_b"], "offered to both");
  await s.engine.idle("thr_t1");
  t.takenBy = "agt_b";
  assert.equal(
    await onTurnEnded(s.h.ctx, s.host, s.engine, { type: "turn.completed", threadId: "thr_t1", agentId: DOER }),
    "moved",
    "the one that did not take it stopped rightly",
  );
  assert.equal(nudges(s).length, 0);
  assert.equal(
    await onTurnEnded(s.h.ctx, s.host, s.engine, { type: "turn.completed", threadId: "thr_t1", agentId: "agt_b" }),
    "nudged",
  );
  assert.equal(nudges(s).length, 1);
});

test("after nudgeMinutes without a hand-over the task goes to the person who asked, once", async () => {
  const s = scene(task());
  await s.wake();
  await s.settle();
  assert.deepEqual(await sweepBaton(s.h.ctx, s.host, s.engine), [], "not yet");
  s.h.advance(31 * MIN);
  assert.deepEqual(await sweepBaton(s.h.ctx, s.host, s.engine), ["tsk_t1"]);
  const made = s.sent.find((c) => c.cap === "tasks.create")!.input;
  assert.equal(made.kind, "unblock");
  assert.deepEqual(made.assigned, { kind: "person", id: OWNER });
  assert.equal(made.parentTaskId, "tsk_t1");
  assert.match(String(made.title), /An agent stopped on "Draft the letter"/);
  // the summary names the button the person presses, in its own label; that press closes this task and the baton wakes the stopped agent (task-baton: an unblock task done wakes its parent)
  const button = "Done, continue"; // the label is pinned to the real button in modules/tasks/tests/unblock-button-label.test.ts
  assert.ok(String(made.summary).includes(`press "${button}" to start it again`), String(made.summary));
  assert.doesNotMatch(String(made.summary), /mark this done|wake|turn/i);
  assert.ok(s.sent.some((c) => c.cap === "chat.post" && /went to a person/.test(String(c.input.body))));
  assert.deepEqual(await sweepBaton(s.h.ctx, s.host, s.engine), [], "only once");
});

test("an agent that could not work because the Vault is locked goes to the person with that cause in words, not just 'it stopped'", async () => {
  const s = scene(task(), { script: [{ type: "error", code: "engine.vault_locked", message: "locked" }] });
  await s.wake();
  await s.settle();
  s.h.advance(31 * MIN);
  assert.deepEqual(await sweepBaton(s.h.ctx, s.host, s.engine), ["tsk_t1"]);
  const summary = String(s.sent.find((c) => c.cap === "tasks.create")!.input.summary);
  assert.match(
    summary,
    /^The agent doing it could not work on it: your Vault key is not on this server\. Open Vyre on your computer and unlock your Vault\. Then press "Done, continue" to start it again\.$/,
  );
  assert.doesNotMatch(summary, /engine\.|vault_locked/);
});

test("when there is nothing to fix first, the item goes straight to what to press", async () => {
  const s = scene(task(), { script: [{ type: "error", code: "engine.no_first_token", message: "silent" }] });
  await s.wake();
  await s.settle();
  s.h.advance(31 * MIN);
  await sweepBaton(s.h.ctx, s.host, s.engine);
  const summary = String(s.sent.find((c) => c.cap === "tasks.create")!.input.summary);
  assert.match(summary, /\. Press "Done, continue" to start it again\.$/, summary);
});

test("the step's nudgeMinutes and escalateTo are the clock and the person", async () => {
  const s = scene(
    task({
      workingNotes: {
        "baton.nudge_minutes": "5",
        "baton.escalate_to": JSON.stringify({ kind: "person", id: "usr_lead" }),
      },
    }),
  );
  await s.wake();
  await s.settle();
  s.h.advance(4 * MIN);
  assert.deepEqual(await sweepBaton(s.h.ctx, s.host, s.engine), []);
  s.h.advance(2 * MIN);
  assert.deepEqual(await sweepBaton(s.h.ctx, s.host, s.engine), ["tsk_t1"]);
  assert.deepEqual(s.sent.find((c) => c.cap === "tasks.create")!.input.assigned, { kind: "person", id: "usr_lead" });
});

test("a baton that moved by itself is never escalated, and a finished task is forgotten", async () => {
  const t = task();
  const s = scene(t);
  await s.wake();
  await s.settle();
  t.state = "in_review";
  t.reviewer = { kind: "person", id: "usr_boss" };
  s.h.advance(60 * MIN);
  assert.deepEqual(await sweepBaton(s.h.ctx, s.host, s.engine), []);
  t.state = "done";
  await sweepBaton(s.h.ctx, s.host, s.engine);
  assert.equal(batonRow(s.h.ctx.db, "tsk_t1"), undefined);
});
