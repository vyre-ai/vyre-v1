// The baton tools (work baton, item 2): submit, ask, block, review and decide are moves on the one state machine. They obey the table of 4.7, the self-review and human-approver rules and the
// review-loop limit; they keep what was handed over in the working notes and as lines in the task's thread; and none of them works for someone who does not hold the baton.
import test from "node:test";
import assert from "node:assert/strict";
import { harness, codeOf, reasonOf } from "../fixtures/db.ts";
import type { Harness } from "../fixtures/db.ts";
import { alice, bob, bot, bot2, cara, owner, newTask } from "../fixtures/seed.ts";
import { findTask } from "../projections.ts";

const doer = { id: bot.id, kind: "agent" as const };
const checker = { id: bot2.id, kind: "agent" as const };
const boss = { id: cara.id };
const me = { id: owner.id };
const svc = { id: "svc_host", kind: "service" as const };

function withThreads(): Harness {
  const h = harness();
  h.callee("chat.start", (i: { scopeId: string }) => ({ thread: { threadId: `thr_${i.scopeId.slice(4)}` } }));
  h.callee("threads.members.add", () => ({}));
  h.callee("threads.add_agent", () => ({}));
  h.callee("chat.post", () => ({ message: {} }));
  return h;
}
/** A work task: the agent does, another agent reviews, Cara approves. */
async function chain(h: Harness, over: Record<string, unknown> = {}): Promise<string> {
  return (await h.call("tasks.create", newTask({ assigned: bot, reviewer: bot2, approver: cara, ...over }), me)).task
    .id as string;
}
const state = (h: Harness, id: string): string => findTask(h.db, id)!.state;
const notes = (h: Harness, id: string): Record<string, string> => findTask(h.db, id)!.workingNotes;
const lines = (h: Harness): string[] =>
  h.threadCalls.filter((c) => c.cap === "chat.post").map((c) => (c.input as { body: string }).body);
async function refused(p: Promise<unknown>, code: string, reason?: string): Promise<void> {
  await assert.rejects(p, (e) => {
    assert.equal(codeOf(e), code);
    if (reason) assert.equal(reasonOf(e), reason);
    return true;
  });
}

test("the baton goes doer, reviewer, approver, done, one tool each", async () => {
  const h = withThreads();
  const id = await chain(h);
  const a = await h.call(
    "tasks.submit",
    { taskId: id, outputs: { letter: "Dear Ms Rivera" }, summary: "Drafted the letter" },
    doer,
  );
  assert.equal(a.next, "review");
  assert.equal(state(h, id), "in_review");
  assert.deepEqual(JSON.parse(notes(h, id).outputs!), { letter: "Dear Ms Rivera" });
  assert.equal(notes(h, id).summary, "Drafted the letter");
  assert.deepEqual(
    h.events.map((e) => e.name),
    ["task.transitioned", "task.requested"],
    "the reviewer is asked: it is their turn",
  );
  const b = await h.call("tasks.review", { taskId: id, verdict: "approve" }, checker);
  assert.equal(b.next, "approval");
  assert.equal(state(h, id), "awaiting_approval");
  const c = await h.call("tasks.decide", { taskId: id, verdict: "approve", reason: "Send it" }, boss);
  assert.equal(c.next, "done");
  assert.equal(state(h, id), "done");
  assert.deepEqual(
    h.events.map((e) => e.name),
    ["task.transitioned", "task.completed", "task.approved"],
  );
  assert.match(lines(h).join("\n"), /Submitted: Drafted the letter[\s\S]*Dear Ms Rivera/);
  assert.match(lines(h).join("\n"), /Reviewed: looks good/);
  assert.match(lines(h).join("\n"), /Approved/);
});

test("a task with no reviewer or approver is done by a submit", async () => {
  const h = withThreads();
  const id = (await h.call("tasks.create", newTask({ assigned: bot }), me)).task.id as string;
  const r = await h.call("tasks.submit", { taskId: id, summary: "Done" }, doer);
  assert.equal(r.next, "done");
  assert.equal(state(h, id), "done");
  assert.deepEqual(JSON.parse(notes(h, id).outputs!), {});
});

test("only the holder of the baton may use a tool, and a tool out of turn says whose turn it is", async () => {
  const h = withThreads();
  const id = await chain(h);
  await refused(
    h.call("tasks.review", { taskId: id, verdict: "approve" }, checker),
    "validation.precondition_failed",
    "not_your_turn",
  );
  await refused(
    h.call("tasks.decide", { taskId: id, verdict: "approve" }, boss),
    "validation.precondition_failed",
    "not_your_turn",
  );
  await refused(
    h.call("tasks.submit", { taskId: id, summary: "Done" }, checker),
    "validation.precondition_failed",
    "wrong_actor",
  );
  await h.call("tasks.submit", { taskId: id, summary: "Drafted" }, doer);
  await refused(
    h.call("tasks.submit", { taskId: id, summary: "Again" }, doer),
    "validation.precondition_failed",
    "not_your_turn",
  );
  await refused(
    h.call("tasks.review", { taskId: id, verdict: "approve" }, doer),
    "validation.precondition_failed",
    "wrong_actor",
  );
  assert.equal(state(h, id), "in_review");
});

test("a submit is refused without a summary, and outputs must match the schema the step recorded", async () => {
  const h = withThreads();
  const id = await chain(h);
  await h.call(
    "tasks.working_notes.set",
    {
      taskId: id,
      key: "output_schema",
      value: JSON.stringify({ type: "object", required: ["letter"], properties: { letter: { type: "string" } } }),
    },
    svc,
  );
  await refused(
    h.call("tasks.submit", { taskId: id, outputs: { letter: "x" }, summary: "  " }, doer),
    "validation.bad_input",
  );
  await assert.rejects(
    h.call("tasks.submit", { taskId: id, outputs: { letter: 7 }, summary: "Drafted" }, doer),
    (e) => {
      assert.equal(codeOf(e), "validation.bad_input");
      assert.match(JSON.stringify(e), /letter/);
      return true;
    },
  );
  await assert.rejects(
    h.call("tasks.submit", { taskId: id, summary: "Drafted" }, doer),
    (e) => codeOf(e) === "validation.bad_input",
  );
  assert.equal(state(h, id), "todo", "nothing moved");
  await h.call("tasks.submit", { taskId: id, outputs: { letter: "ok" }, summary: "Drafted" }, doer);
  assert.equal(state(h, id), "in_review");
});

test("a reviewer sends back with numbered fixes, the doer sees them, and a new submit clears them", async () => {
  const h = withThreads();
  const id = await chain(h);
  await h.call("tasks.submit", { taskId: id, summary: "Drafted" }, doer);
  await refused(
    h.call("tasks.review", { taskId: id, verdict: "send_back" }, checker),
    "validation.precondition_failed",
    "fixes_required",
  );
  await refused(
    h.call("tasks.review", { taskId: id, verdict: "send_back", fixes: ["  "] }, checker),
    "validation.precondition_failed",
    "fixes_required",
  );
  const r = await h.call(
    "tasks.review",
    { taskId: id, verdict: "send_back", fixes: ["Use her full name", "Cut the second paragraph"] },
    checker,
  );
  assert.equal(r.next, "fixes");
  assert.equal(state(h, id), "doing");
  assert.equal(r.task.reviewLoops, 1);
  assert.deepEqual(JSON.parse(notes(h, id).fixes!), ["Use her full name", "Cut the second paragraph"]);
  assert.match(lines(h).join("\n"), /Sent back with fixes:\n1\. Use her full name\n2\. Cut the second paragraph/);
  assert.ok(h.events.some((e) => e.name === "task.sent_back" && /1\. Use her full name/.test(String(e.payload.note))));
  await h.call("tasks.submit", { taskId: id, summary: "Fixed both" }, doer);
  assert.equal(notes(h, id).fixes, undefined);
  assert.equal(state(h, id), "in_review");
});

test("after the review loop limit an agent reviewer hands the decision to a person", async () => {
  const h = withThreads();
  const id = await chain(h);
  for (let i = 0; i < 2; i++) {
    await h.call("tasks.submit", { taskId: id, summary: `Try ${i + 1}` }, doer);
    await h.call("tasks.review", { taskId: id, verdict: "send_back", fixes: [`Fix ${i + 1}`] }, checker);
  }
  await h.call("tasks.submit", { taskId: id, summary: "Try 3" }, doer);
  const r = await h.call("tasks.review", { taskId: id, verdict: "send_back", fixes: ["Still wrong"] }, checker);
  assert.equal(r.next, "person");
  assert.equal(state(h, id), "in_review", "the work waits for the person");
  assert.deepEqual(
    findTask(h.db, id)!.reviewer,
    { kind: "person", id: owner.id },
    "the person behind the task is the reviewer now",
  );
  assert.deepEqual(JSON.parse(notes(h, id).fixes!), ["Still wrong"]);
  assert.ok(h.events.some((e) => e.name === "task.assigned" && e.payload.slot === "reviewer"));
  // the person is not held to the limit and sends it back by the same tool
  const p = await h.call("tasks.review", { taskId: id, verdict: "send_back", fixes: ["Redo the intro"] }, me);
  assert.equal(p.next, "fixes");
  assert.equal(state(h, id), "doing");
});

test("a reviewer cannot hand off to a person when none can be found: it is refused by name", async () => {
  const h = withThreads();
  const id = (await h.call("tasks.create", newTask({ assigned: bot, reviewer: bot2 }), svc)).task.id as string;
  for (let i = 0; i < 2; i++) {
    await h.call("tasks.submit", { taskId: id, summary: `Try ${i + 1}` }, doer);
    await h.call("tasks.review", { taskId: id, verdict: "send_back", fixes: [`Fix ${i + 1}`] }, checker);
  }
  await h.call("tasks.submit", { taskId: id, summary: "Try 3" }, doer);
  await refused(
    h.call("tasks.review", { taskId: id, verdict: "send_back", fixes: ["No"] }, checker),
    "validation.precondition_failed",
    "review_loop_limit",
  );
});

test("an approver rejects with a reason, the doer gets it as the fix, and the human-approver rule holds", async () => {
  const h = withThreads();
  const id = await chain(h, { approver: cara });
  await h.call("tasks.submit", { taskId: id, summary: "Drafted" }, doer);
  await h.call("tasks.review", { taskId: id, verdict: "approve" }, checker);
  await refused(
    h.call("tasks.decide", { taskId: id, verdict: "reject" }, boss),
    "validation.precondition_failed",
    "reason_required",
  );
  const r = await h.call("tasks.decide", { taskId: id, verdict: "reject", reason: "Wrong client" }, boss);
  assert.equal(r.next, "fixes");
  assert.equal(state(h, id), "doing");
  assert.deepEqual(JSON.parse(notes(h, id).fixes!), ["Wrong client"]);
  assert.ok(h.events.some((e) => e.name === "task.rejected"));

  const g = withThreads();
  g.policy("tasks.require_human_approver", true);
  const t = (await g.call("tasks.create", newTask({ assigned: bot, approver: alice }), me)).task.id as string;
  await g.call("tasks.submit", { taskId: t, summary: "Drafted" }, doer);
  assert.equal(state(g, t), "awaiting_approval");
  await assert.rejects(
    g.call("tasks.decide", { taskId: t, verdict: "approve" }, { id: bot2.id, kind: "agent" }),
    "an agent who is not the approver cannot decide",
  );
});

test("an agent cannot approve its own work, even with the baton in its hand", async () => {
  const h = withThreads();
  h.policy("tasks.allow_self_review", false);
  await refused(
    h.call("tasks.create", newTask({ assigned: bot, reviewer: bot }), me),
    "validation.precondition_failed",
    "self_review",
  );
});

test("ask opens an Answer task for the requester, the work waits on it, and the same question is not asked twice", async () => {
  const h = withThreads();
  const id = await chain(h);
  const q = await h.call("tasks.ask", { taskId: id, question: "Which date is right, 3 May or 5 May?" }, doer);
  const child = findTask(h.db, q.answerTaskId)!;
  assert.equal(child.kind, "answer");
  assert.deepEqual(child.assigned, { kind: "person", id: owner.id }, "the person who asked for the work is asked");
  assert.equal(child.parentTaskId, id);
  assert.equal(child.summary, "Which date is right, 3 May or 5 May?");
  assert.equal(q.task.blocked, true, "the work shows Blocked while the question is open");
  assert.equal(state(h, id), "todo");
  const again = await h.call("tasks.ask", { taskId: id, question: "Which date is right, 3 May or 5 May?" }, doer);
  assert.equal(again.answerTaskId, q.answerTaskId);
  assert.equal(h.db.all("SELECT id FROM tasks_meta WHERE kind = 'answer'").length, 1);
  assert.match(lines(h).join("\n"), /Question for a person: Which date/);
  // answering it unblocks the work and the answer is on the child
  await h.call("tasks.act", { taskId: q.answerTaskId, action: "answer", answer: { date: "5 May" } }, me);
  const after = (await h.call("tasks.get", { taskId: id }, me)).task;
  assert.equal(after.blocked, false);
  assert.equal(JSON.parse(findTask(h.db, q.answerTaskId)!.workingNotes.answer!).date, "5 May");
});

test("ask can name who to ask, and only the doer asks", async () => {
  const h = withThreads();
  const id = await chain(h);
  const q = await h.call(
    "tasks.ask",
    { taskId: id, question: "Can you share the file?", to: { kind: "person", id: bob.id } },
    doer,
  );
  assert.deepEqual(findTask(h.db, q.answerTaskId)!.assigned, { kind: "person", id: bob.id });
  await refused(
    h.call("tasks.ask", { taskId: id, question: "Me too" }, checker),
    "validation.precondition_failed",
    "wrong_actor",
  );
  await h.call("tasks.submit", { taskId: id, summary: "Drafted" }, doer);
  await refused(
    h.call("tasks.ask", { taskId: id, question: "Late" }, doer),
    "validation.precondition_failed",
    "not_your_turn",
  );
});

test("block opens an Unblock task for whoever the task escalates to, else the person behind it", async () => {
  const h = withThreads();
  const id = await chain(h);
  const a = await h.call("tasks.block", { taskId: id, reason: "I cannot open the client folder" }, doer);
  const child = findTask(h.db, a.unblockTaskId)!;
  assert.equal(child.kind, "unblock");
  assert.deepEqual(child.assigned, { kind: "person", id: owner.id });
  assert.equal(a.task.blocked, true);
  assert.equal(
    (await h.call("tasks.block", { taskId: id, reason: "I cannot open the client folder" }, doer)).unblockTaskId,
    a.unblockTaskId,
    "one open block at a time",
  );

  const g = withThreads();
  const t = await chain(g);
  await g.call(
    "tasks.working_notes.set",
    { taskId: t, key: "baton.escalate_to", value: JSON.stringify({ kind: "person", id: bob.id }) },
    svc,
  );
  const b = await g.call("tasks.block", { taskId: t, reason: "Need access" }, doer);
  assert.deepEqual(findTask(g.db, b.unblockTaskId)!.assigned, { kind: "person", id: bob.id });
});

test("the baton is for work tasks: a request is answered with tasks.act", async () => {
  const h = withThreads();
  const id = (await h.call("tasks.create", newTask({ kind: "approve", assigned: alice }), me)).task.id as string;
  await refused(
    h.call("tasks.decide", { taskId: id, verdict: "approve" }, { id: alice.id }),
    "validation.precondition_failed",
    "not_work",
  );
});

test("a task starts with the notes it is given, so the agent woken the moment it exists already has its brief", async () => {
  const h = withThreads();
  const id = (
    await h.call(
      "tasks.create",
      newTask({
        assigned: bot,
        notes: {
          brief: "Goal\nDraft it.",
          done_means: '["Names the client"]',
          decision_id: "dec_x",
          payload_hash: "h",
        },
      }),
      me,
    )
  ).task.id as string;
  assert.deepEqual(
    notes(h, id),
    { brief: "Goal\nDraft it.", done_means: '["Names the client"]' },
    "the keys a held act owns are never taken from here",
  );
  const t = findTask(h.db, id)!;
  assert.equal(t.decisionId, undefined);
});

test("baton.owner (whom an agent's turns on a task act for) is written only by a person for themselves or by the server; a person who starts a waiting task becomes it (lead 12 Nov)", async () => {
  const h = withThreads();
  const auto = { id: "svc_0123456789abcdef0123456789abcdef", kind: "service" as const };
  // an Automation's service makes the task and cannot name a person for it, at create or after
  const id = (
    await h.call(
      "tasks.create",
      newTask({ assigned: bot, reviewer: cara, notes: { brief: "Triage it", "baton.owner": cara.id } }),
      auto,
    )
  ).task.id as string;
  assert.equal(notes(h, id)["baton.owner"], undefined, "a service cannot name a person at create");
  await refused(
    h.call("tasks.working_notes.set", { taskId: id, key: "baton.owner", value: cara.id }, auto),
    "validation.field_locked",
  );
  await refused(
    h.call("tasks.working_notes.set", { taskId: id, key: "baton.owner", value: cara.id }, doer),
    "validation.field_locked",
  );
  await refused(
    h.call("tasks.working_notes.set", { taskId: id, key: "baton.owner", value: cara.id }, me),
    "validation.field_locked",
  );
  await refused(
    h.call("tasks.working_notes.set", { taskId: id, key: "baton.waiting", value: "anything" }, doer),
    "validation.field_locked",
  );
  // the server writes the waiting line; Cara, who is on the task, starts it: her press names her and the line goes
  await h.call(
    "tasks.working_notes.set",
    {
      taskId: id,
      key: "baton.waiting",
      value: "This came from an automation and has nobody's permission to act yet. Open it to run it as yourself.",
    },
    svc,
  );
  await h.call("tasks.act", { taskId: id, action: "start" }, boss);
  assert.equal(notes(h, id)["baton.owner"], cara.id, "the person who started it");
  assert.equal(notes(h, id)["baton.waiting"], undefined, "the line goes");
  assert.equal(state(h, id), "doing");
  // a person may still name themselves (a person handing a task on is a person's yes)
  const mine = (await h.call("tasks.create", newTask({ assigned: bot, notes: { "baton.owner": owner.id } }), me)).task
    .id as string;
  assert.equal(notes(h, mine)["baton.owner"], owner.id);
});

test("a task an agent makes records the person it was acting for, from the session and never from the input, and nobody can change it (lead 12 Nov)", async () => {
  const h = withThreads();
  const id = (
    await h.call(
      "tasks.create",
      newTask({ assigned: bot2, notes: { brief: "Check it", "baton.acting_for": cara.id } }),
      { ...doer, actingFor: owner.id },
    )
  ).task.id as string;
  assert.equal(notes(h, id)["baton.acting_for"], owner.id, "the session's person, not the input's");
  await refused(
    h.call("tasks.working_notes.set", { taskId: id, key: "baton.acting_for", value: cara.id }, doer),
    "validation.field_locked",
  );
  await refused(
    h.call("tasks.working_notes.set", { taskId: id, key: "baton.acting_for", value: cara.id }, svc),
    "validation.field_locked",
  );
  const none = (await h.call("tasks.create", newTask({ assigned: bot2 }), doer)).task.id as string;
  assert.equal(notes(h, none)["baton.acting_for"], undefined, "an agent acting for nobody records nobody");
});

test("an agent cannot remove the person its task acts for, and a person who starts a waiting task must be able to give the agent work (review 12 Nov, 5 and 6)", async () => {
  const h = withThreads();
  const auto = { id: "svc_0123456789abcdef0123456789abcdef", kind: "service" as const };
  const id = (
    await h.call("tasks.create", newTask({ assigned: bot, reviewer: cara, notes: { brief: "Triage it" } }), auto)
  ).task.id as string;
  await h.call(
    "tasks.working_notes.set",
    {
      taskId: id,
      key: "baton.waiting",
      value: "This came from an automation and has nobody's permission to act yet. Open it to run it as yourself.",
    },
    svc,
  );
  // Cara may not give the agent work: her Start is refused, and nothing is written
  h.callee("agents.outside.usable", () => ({ usable: false }));
  await refused(h.call("tasks.act", { taskId: id, action: "start" }, boss), "validation.precondition_failed");
  assert.equal(notes(h, id)["baton.owner"], undefined);
  h.callee("agents.outside.usable", () => ({ usable: true }));
  await h.call("tasks.act", { taskId: id, action: "start" }, boss);
  assert.equal(notes(h, id)["baton.owner"], cara.id);
  // the doing agent cannot drop her to fall back to someone else; nor the waiting line; she may remove her own
  await refused(
    h.call("tasks.working_notes.delete", { taskId: id, key: "baton.owner" }, doer),
    "validation.field_locked",
  );
  await refused(
    h.call("tasks.working_notes.delete", { taskId: id, key: "baton.acting_for" }, boss),
    "validation.field_locked",
  );
  await h.call("tasks.working_notes.delete", { taskId: id, key: "baton.owner" }, boss);
  assert.equal(notes(h, id)["baton.owner"], undefined);
});

test("a baton turn (the engine woke the agent) is refused when it names another task's id, with the right one named; its own id, a chat of another kind and a caller who is not an agent go on as before", async () => {
  const h = withThreads();
  const make = async (title?: string): Promise<string> =>
    (await h.call("tasks.create", newTask({ assigned: bot, ...(title ? { title } : {}) }), me)).task.id as string;
  const own = await make();
  const other = await make("Another task");
  let scope: { scopeType?: string; scopeId?: string } = { scopeType: "task", scopeId: own };
  h.callee("threads.get", () => ({ thread: { threadId: "thr_own", ...scope } }));
  const woken = { ...doer, thread: "thr_own", turn: { kind: "wake" } };
  await assert.rejects(h.call("tasks.submit", { taskId: other, summary: "Done" }, woken), (e) => {
    assert.equal(codeOf(e), "validation.precondition_failed");
    assert.equal(reasonOf(e), "wrong_task");
    assert.match(
      String((e as { error?: { message?: string } }).error?.message),
      new RegExp(`Use taskId ${own}, not ${other}`),
    );
    return true;
  });
  assert.equal(state(h, other), "todo", "the other task did not move");
  for (const fn of ["ask", "block"] as const) {
    const input = fn === "ask" ? { taskId: other, question: "Which?" } : { taskId: other, reason: "Stuck" };
    await refused(h.call(`tasks.${fn}`, input, woken), "validation.precondition_failed", "wrong_task");
  }
  assert.equal(
    (await h.call("tasks.submit", { taskId: own, summary: "Done" }, woken)).next,
    "done",
    "its own task goes",
  );
  scope = { scopeType: "record", scopeId: "rec_x" };
  assert.equal(
    (await h.call("tasks.submit", { taskId: other, summary: "Done" }, woken)).next,
    "done",
    "a chat that is not a task's own chat does not bind the call",
  );
});

test("a turn a person started, a held call answered, an interrupt, a hand-off, a turn of unknown cause and a caller who is not an agent are never refused for naming another task", async () => {
  const h = withThreads();
  const make = async (title: string): Promise<string> =>
    (await h.call("tasks.create", newTask({ assigned: bot, title }), me)).task.id as string;
  const own = await make("Send Noah the figures");
  h.callee("threads.get", () => ({ thread: { threadId: "thr_own", scopeType: "task", scopeId: own } }));
  const named = async (turn: { kind: string } | undefined, who = doer): Promise<unknown> => {
    const t = await make(`Other ${Math.random().toString(36).slice(2, 8)}`);
    return (
      await h.call(
        "tasks.submit",
        { taskId: t, summary: "Done" },
        { ...who, thread: "thr_own", ...(turn ? { turn } : {}) },
      )
    ).next;
  };
  for (const kind of ["message", "resume", "interrupt", "handoff"])
    assert.equal(await named({ kind }), "done", `a ${kind} turn may act on another task`);
  assert.equal(await named(undefined), "done", "a turn of unknown cause is not refused");
  // a person is not an agent: the guard does not look at them (their call may fail for its own reasons, never this one)
  const t = await make("Another for a person");
  const p = await h
    .call("tasks.submit", { taskId: t, summary: "Done" }, { id: me.id, thread: "thr_own", turn: { kind: "wake" } })
    .catch((e) => e);
  assert.notEqual(reasonOf(p), "wrong_task");
});

test("an agent that hands a task in reports it to the Forum of the task's own project; a person, or a task on no project, posts nothing", async () => {
  const run = async (who: { id: string; kind?: "agent" }, recordId: string | undefined, assigned: unknown) => {
    const h = withThreads();
    h.callee("projects.list", () => ({ projects: [{ projectId: "prj_calls", recordId: "rec_calls" }, { projectId: "prj_quiet", recordId: "rec_quiet" }] }));
    h.callee("forum.post", () => ({ post: {} }));
    const id = (await h.call("tasks.create", newTask({ assigned, ...(recordId ? { recordId } : {}) }), me)).task.id as string;
    await h.call("tasks.submit", { taskId: id, summary: "Drafted the letter" }, { ...who, thread: "thr_work" });
    return h.calls.filter((c) => c.cap === "forum.post").map((c) => c.input as Record<string, unknown>);
  };
  const [post, ...more] = await run(doer, "rec_quiet", bot);
  assert.equal(more.length, 0);
  assert.deepEqual([post!["place"], post!["projectId"], post!["body"]], ["project", "prj_quiet", "Finished: Draft the engagement letter\nDrafted the letter"]);
  assert.deepEqual(await run(doer, "rec_contact", bot), []);
  assert.deepEqual(await run(doer, undefined, bot), []);
  assert.deepEqual(await run({ id: alice.id }, "rec_quiet", alice), []);
});

test("a task is handed in even when the report cannot be posted", async () => {
  const h = withThreads();
  h.callee("projects.list", () => ({ projects: [{ projectId: "prj_calls", recordId: "rec_calls" }] }));
  h.callee("forum.post", () => {
    throw new Error("the Forum is down");
  });
  const id = (await h.call("tasks.create", newTask({ assigned: bot, recordId: "rec_calls" }), me)).task.id as string;
  await h.call("tasks.submit", { taskId: id, summary: "Drafted the letter" }, { ...doer, thread: "thr_work" });
  assert.equal(state(h, id), "done");
});

test("a hand-in that still waits for a review is not announced as finished", async () => {
  const h = withThreads();
  h.callee("projects.list", () => ({ projects: [{ projectId: "prj_calls", recordId: "rec_calls" }] }));
  h.callee("forum.post", () => ({ post: {} }));
  const id = (await h.call("tasks.create", newTask({ assigned: bot, reviewer: bot2, recordId: "rec_calls" }), me)).task.id as string;
  await h.call("tasks.submit", { taskId: id, summary: "Drafted the letter" }, { ...doer, thread: "thr_work" });
  const body = (h.calls.find((c) => c.cap === "forum.post")!.input as { body: string }).body;
  assert.match(body, /^Handed in for review: /);
});
