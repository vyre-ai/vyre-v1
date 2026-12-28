// The one read of the work beside a chat: one row for each one at work, and never "done" while something is open, stopped, failed or not known.
import test from "node:test";
import assert from "node:assert/strict";
import { workView } from "../handlers/work-view.ts";
import { NOW, codeOf } from "../fixtures/harness.ts";
import { A, B, T, kinds, question, world } from "../fixtures/work-world.ts";
import type { EngineCtx } from "../projections.ts";

test("work that really ended is done, with one row for the agent and its own cost", async () => {
  const w = world();
  w.typed("Make the page", NOW - 9000, [A]);
  w.turn(A, NOW - 8900, NOW - 5000, "completed", { cost: 300 });
  w.post(A, "The page is ready.", NOW - 5000);
  const v = await w.view();
  assert.equal(v.done, true);
  assert.deepEqual(v.missing, []);
  assert.equal(v.rows.length, 1);
  const r = v.rows[0]!;
  assert.deepEqual([r.kind, r.name, r.state, r.startedAt, r.endedAt, r.tokensIn, r.costMicros], ["agent", "Mira", "done", NOW - 8900, NOW - 5000, 1000, 300]);
});

test("an agent at work is working and nothing is done", async () => {
  const w = world();
  w.typed("Make the page", NOW - 9000, [A]);
  w.turn(A, NOW - 8900, undefined, "running");
  const v = await w.view();
  assert.equal(v.done, false);
  assert.deepEqual(kinds(v), ["working"]);
  assert.equal(v.rows[0]?.state, "working");
  assert.equal(v.top?.agentId, A);
});

test("an agent whose server went away reads stopped, never working and never done", async () => {
  const w = world();
  w.typed("Make the page", NOW - 9000, [A]);
  w.turn(A, NOW - 8900, undefined, "running");
  w.h.db.run("UPDATE engine_thread_lease SET expires_at = ?", NOW - 1);
  const v = await w.view();
  assert.equal(v.rows[0]?.state, "stopped");
  assert.deepEqual([v.done, kinds(v)], [false, ["stopped"]]);
});

test("a chat where nothing was asked is not done", async () => {
  const v = await world().view();
  assert.deepEqual([v.done, v.rows, v.missing], [false, [], []]);
});

test("a question card that waits is missing until it is answered", async () => {
  const w = world();
  w.typed("Make the page", NOW - 9000, [A]);
  w.turn(A, NOW - 8900, NOW - 5000, "completed");
  w.post(A, "", NOW - 5500, [question("waiting")]);
  const v = await w.view();
  assert.equal(v.done, false);
  assert.deepEqual(v.missing.map((m) => [m.kind, m.agentId, m.text]), [["question", A, "Which price?"]]);
  assert.equal(v.rows[0]?.state, "needs_you");
});

test("an answered or taken back question is not missing; at the moment it was open it is", async () => {
  const w = world();
  w.typed("Make the page", NOW - 9000, [A]);
  w.turn(A, NOW - 8900, NOW - 5000, "completed");
  w.post(A, "", NOW - 5500, [question("done", { answeredAt: NOW - 3000 })]);
  assert.equal((await w.view()).done, true);
  assert.deepEqual(kinds(await w.view(NOW - 4000)), ["question"]);
});

test("a question in plain words stays open, also when the person writes to another agent, until they answer that agent", async () => {
  const w = world();
  w.typed("Make the page", NOW - 9000, [A]);
  w.turn(A, NOW - 8900, NOW - 8000, "completed");
  w.post(A, "The page is there. Which price shall I use?", NOW - 8000);
  w.typed("Dex, check the text", NOW - 7000, [B]);
  w.turn(B, NOW - 6900, NOW - 6000, "completed");
  w.post(B, "The text is fine.", NOW - 6000);
  let v = await w.view();
  assert.deepEqual([v.done, kinds(v)], [false, ["question"]]);
  assert.deepEqual(v.rows.map((r) => r.agentId), [A, B], "one piece of work, both in it");
  w.typed("29", NOW - 5000, [A]);
  w.turn(A, NOW - 4900, NOW - 4000, "completed");
  w.post(A, "The price is on the page.", NOW - 4000);
  v = await w.view();
  assert.deepEqual([v.done, v.rows.length], [true, 2]);
});

test("a new message after finished work starts a new piece", async () => {
  const w = world();
  w.typed("Dex, check the text", NOW - 9000, [B]);
  w.turn(B, NOW - 8900, NOW - 8000, "failed");
  w.typed("Mira, make the page", NOW - 7000, [A]);
  w.turn(A, NOW - 6900, NOW - 6000, "completed");
  w.post(A, "Ready.", NOW - 6000);
  const v = await w.view();
  assert.deepEqual([v.done, v.rows.map((r) => r.agentId)], [true, [A]]);
  assert.deepEqual((await w.view(NOW - 7500)).rows.map((r) => [r.agentId, r.state]), [[B, "failed"]], "a past moment has the piece of that moment");
});

test("a message written while somebody works belongs to the same piece", async () => {
  const w = world();
  w.typed("Make the page", NOW - 9000, [A]);
  w.turn(A, NOW - 8900, NOW - 6000, "completed");
  w.typed("Dex, check the text", NOW - 7000, [B]);
  w.turn(B, NOW - 6900, NOW - 5000, "failed");
  const v = await w.view();
  assert.deepEqual(v.rows.map((r) => [r.agentId, r.state]), [[A, "done"], [B, "failed"]]);
  assert.deepEqual([v.done, kinds(v)], [false, ["failed"]]);
});

test("stopped, failed and a message nobody took yet are each named", async () => {
  for (const [state, kind] of [["cancelled", "stopped"], ["failed", "failed"]] as const) {
    const w = world();
    w.typed("Make the page", NOW - 9000, [A]);
    w.turn(A, NOW - 8900, NOW - 6000, state);
    const v = await w.view();
    assert.deepEqual([v.done, kinds(v)], [false, [kind]]);
  }
  const q = world();
  q.typed("Make the page", NOW - 9000, [A], "queued");
  assert.deepEqual([(await q.view()).done, kinds(await q.view())], [false, ["waiting"]]);
  const c = world();
  c.typed("Make the page", NOW - 9000, [A], "cancelled", "person");
  const v = await c.view();
  assert.deepEqual([v.done, kinds(v), v.rows[0]?.state], [false, ["stopped"], "stopped"], "stopped before it began");
});

test("a second try that worked takes the place of the one that failed", async () => {
  const w = world();
  w.typed("Make the page", NOW - 9000, [A]);
  w.turn(A, NOW - 8900, NOW - 8000, "failed");
  w.turn(A, NOW - 7900, NOW - 6000, "completed");
  assert.equal((await w.view()).done, true);
});

test("the failure of one person's request is not hidden by the agent's good answer to another", async () => {
  const w = world();
  w.typed("Make the page", NOW - 9000, [A]);
  w.turn(A, NOW - 8900, NOW - 6000, "failed");
  w.row(A, NOW - 5900, { messageId: w.post("usr_other", "What day is it?", NOW - 5900), from: "usr_other" });
  w.turn(A, NOW - 5800, NOW - 5000, "completed", { asker: "usr_other", cost: 700 });
  const v = await w.view();
  assert.deepEqual([v.done, v.rows.length, v.rows[0]?.state, v.rows[0]?.costMicros], [false, 1, "failed", 0]);
});

test("an open step is missing and gives the count; another person's list is not shown", async () => {
  const w = world();
  w.typed("Make the page", NOW - 9000, [A]);
  w.turn(A, NOW - 8900, NOW - 6000, "completed");
  w.steps(A, [{ text: "Write it", state: "done" }, { text: "Try it on a phone", state: "open" }]);
  w.steps(B, [{ text: "Private thing", state: "open" }], "usr_other");
  const v = await w.view();
  assert.deepEqual(v.missing.map((m) => [m.kind, m.text]), [["step", "Try it on a phone"]]);
  assert.deepEqual(v.rows[0]?.count, { done: 1, total: 2 });
  assert.equal(v.plan.length, 1);
  assert.ok(!JSON.stringify(v).includes("Private thing"));
});

test("an agent whose question was answered and that has not gone on yet waits: it asks nothing and nothing is done, until its next turn ends", async () => {
  const w = world();
  w.typed("Make the page", NOW - 9000, [A]);
  const id = w.turn(A, NOW - 8900, undefined, "waiting");
  w.h.db.run("INSERT INTO engine_waits (task_id, thread_id, turn_id, agent_id, call_id, tool_name, asker, at) VALUES ('blk_q', ?, ?, ?, 'call_1', 'ask_question', ?, ?)", T, id, A, w.me, NOW - 6000);
  w.post(A, "", NOW - 6000, [question("done", { answeredAt: NOW - 100 })]);
  const v = await w.view();
  assert.deepEqual([v.done, v.rows[0]?.state, kinds(v)], [false, "waiting", ["waiting"]]);
  w.h.db.run("UPDATE engine_waits SET resolution = '{}', wake_qseq = -1");
  w.turn(A, NOW - 90, NOW - 10, "completed");
  assert.deepEqual([(await w.view()).done, (await w.view()).missing], [true, []]);
});

test("an approval asked in this chat is missing", async () => {
  const w = world();
  w.typed("Send the mail", NOW - 9000, [A]);
  w.turn(A, NOW - 8900, NOW - 6000, "completed");
  w.stub["tasks.needs_you"] = (i) => ({ items: i["askedIn"] === T ? [{ task: { id: "tsk_1", title: "Send the mail to Ana", createdAt: NOW - 6500 } }] : [], total: 1 });
  const v = await w.view();
  assert.deepEqual([v.done, v.missing.map((m) => [m.kind, m.text])], [false, [["asked", "Send the mail to Ana"]]]);
});

test("a turn held for somebody's yes waits for you once, not twice", async () => {
  const w = world();
  w.typed("Make the page", NOW - 9000, [A]);
  const id = w.turn(A, NOW - 8900, undefined, "waiting");
  w.h.db.run("INSERT INTO engine_turn_parks (turn_id, block_id, at) VALUES (?, 'blk_q', ?)", id, NOW - 6000);
  w.post(A, "", NOW - 6000, [question("waiting")]);
  const v = await w.view();
  assert.deepEqual([v.rows[0]?.state, kinds(v)], ["needs_you", ["question"]]);
});

test("a command is a row of its own kind; one under three seconds is left out unless it failed", async () => {
  const w = world();
  w.typed("Build it", NOW - 90_000, [A]);
  w.turn(A, NOW - 89_000, NOW - 5000, "completed");
  w.own("c1", { from: NOW - 80_000, to: NOW - 60_000, state: "done", command: true });
  w.own("c2", { from: NOW - 50_000, to: NOW - 49_000, state: "done", command: true });
  w.own("c3", { from: NOW - 40_000, to: NOW - 30_000, state: "done" });
  let v = await w.view();
  assert.deepEqual(v.rows.map((r) => r.kind), ["agent", "command", "helper"]);
  assert.equal(v.rows[1]?.tokensIn, undefined, "nobody measured it");
  assert.equal(v.done, true);
  w.own("c4", { from: NOW - 20_000, to: NOW - 19_000, state: "failed", command: true });
  v = await w.view();
  assert.deepEqual([v.done, kinds(v)], [false, ["failed"]]);
});

test("another person's command shows no words of it", async () => {
  const w = world();
  w.typed("Build it", NOW - 90_000, [A]);
  w.turn(A, NOW - 89_000, NOW - 5000, "completed");
  w.own("c1", { from: NOW - 80_000, to: NOW - 60_000, state: "done", command: true, asker: "usr_other" });
  assert.ok(!JSON.stringify(await w.view()).includes("Build the app"));
});

test("a command a key account runs comes from the run tree", async () => {
  const w = world();
  w.typed("Build it", NOW - 90_000, [A]);
  w.turn(A, NOW - 89_000, NOW - 5000, "completed");
  w.stub["runs.tree.find"] = (i) => {
    assert.equal(i["kind"], "terminal");
    return { roots: [{ rootRun: "run_r", runId: "run_1", kind: "terminal", status: "running", startedAt: NOW - 70_000, full: true, name: "A command in the terminal", whoId: A }] };
  };
  const v = await w.view();
  assert.deepEqual(v.rows.map((r) => [r.kind, r.state]), [["agent", "done"], ["command", "working"]]);
  assert.deepEqual([v.done, kinds(v)], [false, ["working"]]);
});

test("a source that cannot be read is not known, never done", async () => {
  for (const cap of ["chat.messages.list", "tasks.needs_you", "runs.tree.find", "chat.helpers.list"]) {
    const w = world();
    w.typed("Make the page", NOW - 9000, [A]);
    w.turn(A, NOW - 8900, NOW - 6000, "completed");
    w.stub[cap] = () => {
      throw new Error("down");
    };
    const v = await w.view();
    assert.equal(v.done, false, cap);
    assert.ok(kinds(v).includes("unknown"), cap);
    assert.equal(v.rows[0]?.agentId, A, `${cap}: what is known still shows`);
  }
});

test("a past moment: what had not begun is not there, what ended later was working, and no step or list of today", async () => {
  const w = world();
  w.typed("Make the page", NOW - 90_000, [A]);
  w.turn(A, NOW - 89_000, NOW - 5000, "completed");
  w.own("c1", { from: NOW - 80_000, to: NOW - 40_000, state: "done", command: true });
  w.own("c2", { from: NOW - 30_000, to: NOW - 20_000, state: "failed", command: true });
  w.steps(A, [{ text: "Try it", state: "open" }]);
  const v = await w.view(NOW - 60_000);
  assert.deepEqual(v.rows.map((r) => [r.kind, r.state, r.endedAt, r.tokensIn]), [["agent", "working", undefined, undefined], ["command", "working", undefined, undefined]]);
  assert.deepEqual([v.now, v.plan, v.done], [false, [], false]);
});

test("typed messages older than the week they are kept for still give the piece, and rows keep their order", async () => {
  const w = world();
  w.typed("Old work", NOW - 9000, [B]);
  w.turn(B, NOW - 8900, NOW - 8000, "failed");
  w.typed("Make the page", NOW - 7000, [A]);
  w.turn(A, NOW - 6900, NOW - 6000, "completed");
  w.h.db.run("DELETE FROM engine_typed_message");
  assert.deepEqual((await w.view()).rows.map((r) => r.agentId), [A]);
});

test("somebody who is not in the chat is told that it does not exist", async () => {
  const w = world();
  const outside: EngineCtx = {
    ...w.ctx,
    async call(cap, input) {
      if (cap === "threads.get") throw Object.assign(new Error("no"), { code: "validation.not_found" });
      return w.ctx.call(cap, input);
    },
  };
  await assert.rejects(workView(outside, { threadId: T }), (e) => codeOf(e) === "validation.not_found");
});
