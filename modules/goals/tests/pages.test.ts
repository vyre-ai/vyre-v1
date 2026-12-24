// A goal's written pages: what proves each piece of the plan done (criteria) and the Decisions board. The laws: criteria are written before the work by whoever sets them,
// only that person (or the owner) changes them, the one doing the work cannot check them; the board is append only and an agent's fact carries its evidence.
import test from "node:test";
import assert from "node:assert/strict";
import { ALINA, HELPER, LEAD, OWNER, STRANGER, host, labGoal, lead, owner, step, world } from "../fixtures/world.ts";
import type { Caller } from "../fixtures/world.ts";
import { handlers } from "../handlers/index.ts";

const helper: Caller = { id: HELPER, kind: "agent", actingFor: OWNER };
const alina: Caller = { id: ALINA, kind: "person", origin: "user" };
const stranger: Caller = { id: STRANGER, kind: "person", origin: "user" };

/** A started goal with one piece of work done by the lead, its criteria written with the plan. */
async function started() {
  const w = world({ count: 120 });
  const { goal } = await w.call(
    "goals.create",
    labGoal({ plan: [{ ...step("reminder", "Remind Lab 7 attendees"), doneMeans: ["Sent to every attendee", "Nobody emailed twice"] }] }),
  );
  const task = [...w.state.tasks.values()].find((t) => t.title === "Remind Lab 7 attendees")!;
  return { w, goal, taskId: task.id };
}
const piece = async (w: Awaited<ReturnType<typeof started>>["w"], goalId: string, taskId: string, who: Caller = owner) =>
  ((await w.call("goals.get", { goalId }, who)).tasks as Array<Record<string, any>>).find((t) => t.taskId === taskId)!; // eslint-disable-line @typescript-eslint/no-explicit-any // standard-ok: test reads a loose goals.get answer

test("the criteria written with the plan are the piece's Done when, set by whoever planned it", async () => {
  const { w, goal, taskId } = await started();
  const p = await piece(w, goal.id, taskId);
  assert.deepEqual(
    p.criteria.map((c: { text: string; met: boolean; how: string }) => [c.text, c.met, c.how]),
    [["Sent to every attendee", false, ""], ["Nobody emailed twice", false, ""]],
  );
  assert.deepEqual(p.setBy, { kind: "person", id: OWNER }, "the owner's own press wrote them");
});

test("the criteria are set through the capability, with how each is checked, and replaced whole", async () => {
  const { w, goal, taskId } = await started();
  const r = await w.call("goals.criteria.set", { goalId: goal.id, taskId, criteria: [{ text: "Sent to every attendee", how: "A count of the table" }, { text: "Subject under 50 characters", how: "A test" }] }, owner);
  assert.deepEqual(r.criteria.map((c: { text: string; how: string }) => [c.text, c.how]), [["Sent to every attendee", "A count of the table"], ["Subject under 50 characters", "A test"]]);
  assert.deepEqual(r.setBy, { kind: "person", id: OWNER });
  const cleared = await w.call("goals.criteria.set", { goalId: goal.id, taskId, criteria: [] }, owner);
  assert.deepEqual(cleared.criteria, []);
  assert.equal((await piece(w, goal.id, taskId)).criteria, undefined, "no criteria, no field");
});

test("only whoever wrote the criteria changes them; the owner always may; the worker may not", async () => {
  const { w, goal, taskId } = await started();
  // the lead writes the criteria of a second piece, so the lead is its setter
  await w.call("goals.plan", { goalId: goal.id, children: [step("list", "Check the list")] }, lead);
  const list = [...w.state.tasks.values()].find((t) => t.title === "Check the list")!.id;
  await w.call("goals.criteria.set", { goalId: goal.id, taskId: list, criteria: [{ text: "Every address verified" }] }, lead);
  assert.deepEqual((await piece(w, goal.id, list)).setBy, { kind: "agent", id: LEAD });
  // a helper agent is neither the planner nor the setter
  await assert.rejects(w.call("goals.criteria.set", { goalId: goal.id, taskId: list, criteria: [{ text: "Anything" }] }, helper), /lead agent or the owner/);
  // the owner's edit wins, and from then on the lead may not change it
  await w.call("goals.criteria.set", { goalId: goal.id, taskId: list, criteria: [{ text: "Every address verified" }, { text: "No duplicates" }] }, owner);
  assert.deepEqual((await piece(w, goal.id, list)).setBy, { kind: "person", id: OWNER });
  await assert.rejects(w.call("goals.criteria.set", { goalId: goal.id, taskId: list, criteria: [{ text: "Easier" }] }, lead), /only they or the owner/);
  // a stranger sees no goal at all
  await assert.rejects(w.call("goals.criteria.set", { goalId: goal.id, taskId, criteria: [{ text: "x" }] }, stranger), /does not exist/);
  // a task outside the plan is not a piece of this goal
  await assert.rejects(w.call("goals.criteria.set", { goalId: goal.id, taskId: "tsk_nope", criteria: [{ text: "x" }] }, owner), /not in this goal/);
});

test("the one doing the work cannot check it; another agent or the owner does, and a change of words keeps what was met", async () => {
  const { w, goal, taskId } = await started();
  // the step is assigned to the lead, so the lead is the worker
  await assert.rejects(w.call("goals.criteria.check", { goalId: goal.id, taskId, index: 0, met: true }, lead), /cannot say it is done/);
  const r = await w.call("goals.criteria.check", { goalId: goal.id, taskId, index: 0, met: true, how: "A count of the table", evidence: "300 of 300" }, helper);
  const first = r.criteria[0];
  assert.equal(first.met, true);
  assert.equal(first.how, "A count of the table");
  assert.equal(first.evidence, "300 of 300");
  assert.deepEqual(first.metBy, { kind: "agent", id: HELPER });
  assert.ok(first.metAt > 0);
  assert.equal(r.criteria[1].met, false);
  // the owner may check too, and reopen
  const again = await w.call("goals.criteria.check", { goalId: goal.id, taskId, index: 1, met: true }, owner);
  assert.equal(again.criteria[1].met, true);
  const reopened = await w.call("goals.criteria.check", { goalId: goal.id, taskId, index: 1, met: false }, owner);
  assert.equal(reopened.criteria[1].met, false);
  assert.equal(reopened.criteria[1].metBy, undefined);
  // rewording one criterion keeps the met state of the one that did not change
  const kept = await w.call("goals.criteria.set", { goalId: goal.id, taskId, criteria: [{ text: "Sent to every attendee" }, { text: "Nobody emailed twice, ever" }] }, owner);
  assert.equal(kept.criteria[0].met, true);
  assert.equal(kept.criteria[0].how, "A count of the table");
  assert.equal(kept.criteria[1].met, false);
  await assert.rejects(w.call("goals.criteria.check", { goalId: goal.id, taskId, index: 9, met: true }, owner), /does not exist/);
  // a person who only sees the goal is not a checker
  await assert.rejects(w.call("goals.criteria.check", { goalId: goal.id, taskId, index: 0, met: true }, stranger), /does not exist/);
  // the server (the engine's own check) may
  const sys = await w.call("goals.criteria.check", { goalId: goal.id, taskId, index: 1, met: true }, host);
  assert.deepEqual(sys.criteria[1].metBy, { kind: "role", id: "system" });
});

test("a criterion set and one checked each leave a line in the goal's activity", async () => {
  const { w, goal, taskId } = await started();
  await w.call("goals.criteria.check", { goalId: goal.id, taskId, index: 0, met: true }, owner);
  const { activity } = await w.call("goals.activity", { goalId: goal.id }, owner);
  assert.ok(activity.some((a: { kind: string; text: string }) => a.kind === "criteria" && /checked "Sent to every attendee"/.test(a.text)));
});

test("Decisions: anyone on the goal writes a question, a decision or a fact; the lines come back by kind, oldest first, with who and when", async () => {
  const { w, goal } = await started();
  const q = await w.call("goals.board.add", { goalId: goal.id, kind: "question", text: "May we email the clinics on Friday?" }, alina);
  const f = await w.call("goals.board.add", { goalId: goal.id, kind: "fact", text: "Dental clinics reply at 9%.", evidence: { kind: "ledger", id: "l-reply-kind", note: "19 replies from 240 emails" } }, helper);
  const d = await w.call("goals.board.add", { goalId: goal.id, kind: "decision", text: "Every send uses subject line A." }, owner);
  assert.deepEqual([q.line.id, f.line.id, d.line.id], ["q1", "f2", "d3"]);
  assert.deepEqual(q.line.by, { kind: "person", id: ALINA });
  assert.deepEqual(f.line.by, { kind: "agent", id: HELPER });
  assert.deepEqual(f.line.evidence, { kind: "ledger", id: "l-reply-kind", note: "19 replies from 240 emails" });
  const b = await w.call("goals.board.list", { goalId: goal.id }, owner);
  assert.deepEqual(b.questions.map((x: { text: string }) => x.text), ["May we email the clinics on Friday?"]);
  assert.deepEqual(b.decisions.map((x: { text: string }) => x.text), ["Every send uses subject line A."]);
  assert.deepEqual(b.facts.map((x: { text: string }) => x.text), ["Dental clinics reply at 9%."]);
  await assert.rejects(w.call("goals.board.list", { goalId: goal.id }, stranger), /does not exist/);
  await assert.rejects(w.call("goals.board.add", { goalId: goal.id, kind: "fact", text: "x" }, stranger), /does not exist/);
});

test("an agent's fact needs its evidence; a person's line does not", async () => {
  const { w, goal } = await started();
  await assert.rejects(w.call("goals.board.add", { goalId: goal.id, kind: "fact", text: "Replies are up." }, lead), /needs its evidence/);
  const ok = await w.call("goals.board.add", { goalId: goal.id, kind: "fact", text: "Replies are up." }, owner);
  assert.equal(ok.line.evidence, undefined);
  await assert.rejects(w.call("goals.board.add", { goalId: goal.id, kind: "fact", text: "   " }, owner), /needs words/);
});

test("two facts that disagree are written as such, and a decision answers a question once", async () => {
  const { w, goal } = await started();
  const a = await w.call("goals.board.add", { goalId: goal.id, kind: "fact", text: "Tuesday beats Friday by 2 to 1." }, owner);
  const b = await w.call("goals.board.add", { goalId: goal.id, kind: "fact", text: "Friday does as well as Tuesday.", disagreesWith: a.line.id }, owner);
  assert.equal(b.line.clash, a.line.id);
  await assert.rejects(w.call("goals.board.add", { goalId: goal.id, kind: "fact", text: "x", disagreesWith: "f99" }, owner), /does not exist/);
  await assert.rejects(w.call("goals.board.add", { goalId: goal.id, kind: "decision", text: "x", disagreesWith: a.line.id }, owner), /Only a fact/);
  const q = await w.call("goals.board.add", { goalId: goal.id, kind: "question", text: "Which day do we send on?" }, owner);
  await assert.rejects(w.call("goals.board.add", { goalId: goal.id, kind: "fact", text: "x", answers: q.line.id }, owner), /Only a decision/);
  const d = await w.call("goals.board.add", { goalId: goal.id, kind: "decision", text: "We send on Tuesday.", answers: q.line.id }, owner);
  assert.equal(d.line.answers, q.line.id);
  assert.deepEqual((await w.call("goals.board.list", { goalId: goal.id }, owner)).questions, [], "an answered question is no longer open");
  await assert.rejects(w.call("goals.board.add", { goalId: goal.id, kind: "decision", text: "Or Friday.", answers: q.line.id }, owner), /answered already/);
});

test("the board is append only: the same line from the same writer is written once, and there is nothing to edit or remove", async () => {
  const { w, goal } = await started();
  const one = await w.call("goals.board.add", { goalId: goal.id, kind: "fact", text: "Bounces are 1.4%." }, owner);
  const two = await w.call("goals.board.add", { goalId: goal.id, kind: "fact", text: "Bounces are 1.4%." }, owner);
  assert.equal(two.line.id, one.line.id);
  assert.equal((await w.call("goals.board.list", { goalId: goal.id }, owner)).facts.length, 1);
  assert.equal(Object.keys(handlers).some((c) => /^goals\.board\.(edit|update|delete|remove)/.test(c)), false);
});

test("what an agent asked with goals.ask is an open question on the board until it is answered there", async () => {
  const { w, goal } = await started();
  await w.call("goals.ask", { goalId: goal.id, decision: "price", question: "Should the reply name a price?", options: ["Yes", "No"] }, lead);
  const b = await w.call("goals.board.list", { goalId: goal.id }, owner);
  const asked = b.questions.find((x: { ask?: boolean }) => x.ask);
  assert.ok(asked, "the ask is on the board");
  assert.equal(asked.text, "Should the reply name a price?");
  assert.deepEqual(asked.by, { kind: "agent", id: LEAD });
});

test("a goal that asks again reads an answer only from a question that was answered", async () => {
  const { w, goal } = await started();
  const ask = { goalId: goal.id, decision: "price", question: "May I spend 900?" };
  const { taskId } = await w.call("goals.ask", ask, lead);
  const task = w.state.tasks.get(taskId)!;
  const again = async () => (await w.call("goals.ask", ask, lead)).answer;
  task.workingNotes["answer"] = "\"Yes\"";
  for (const state of ["todo", "canceled"]) {
    task.state = state;
    assert.equal(await again(), undefined, state);
  }
  task.state = "done";
  assert.equal(await again(), "\"Yes\"");
  delete task.workingNotes["answer"];
  task.workingNotes["outputs"] = "\"Yes\"";
  assert.equal(await again(), undefined, "handed in work is no answer");
});

test("an agent acting for the person who holds the piece cannot say it is done; one acting for someone else can (review C-1)", async () => {
  const { w, goal, taskId } = await started();
  // the piece is held by a person, Alina
  w.state.tasks.get(taskId)!.assigned = { kind: "person", id: ALINA } as never;
  const forHolder: Caller = { id: HELPER, kind: "agent", actingFor: ALINA };
  await assert.rejects(
    w.call("goals.criteria.check", { goalId: goal.id, taskId, index: 0, met: true }, forHolder),
    /cannot say it is done/,
  );
  const ok = await w.call("goals.criteria.check", { goalId: goal.id, taskId, index: 0, met: true }, helper);
  assert.equal(ok.criteria[0].met, true, "an agent acting for the owner may");
});

test("when the one holding the piece cannot be read, a checker is refused, never let through (review C-1)", async () => {
  const { w, goal, taskId } = await started();
  w.state.tasks.delete(taskId); // tasks.get now fails
  await assert.rejects(
    w.call("goals.criteria.check", { goalId: goal.id, taskId, index: 0, met: true }, helper),
    /Could not tell who is doing this piece/,
  );
  const r = await w.call("goals.criteria.check", { goalId: goal.id, taskId, index: 0, met: true }, owner);
  assert.equal(r.criteria[0].met, true, "the owner needs no one to be named");
});

test("once work on a piece has started, only its owner changes or clears what done means (review C-2)", async () => {
  const { w, goal } = await started();
  await w.call("goals.plan", { goalId: goal.id, children: [step("list", "Check the list")] }, lead);
  const list = [...w.state.tasks.values()].find((t) => t.title === "Check the list")!.id;
  await w.call("goals.criteria.set", { goalId: goal.id, taskId: list, criteria: [{ text: "Every address verified" }] }, lead);
  // before the work starts the lead who wrote them may still change them
  await w.call("goals.criteria.set", { goalId: goal.id, taskId: list, criteria: [{ text: "Every address verified twice" }] }, lead);
  w.db.run("UPDATE goals_task SET state = 'doing' WHERE task_id = ?", list);
  await assert.rejects(
    w.call("goals.criteria.set", { goalId: goal.id, taskId: list, criteria: [{ text: "Anything" }] }, lead),
    /only the owner can change what done means/,
  );
  await assert.rejects(
    w.call("goals.criteria.set", { goalId: goal.id, taskId: list, criteria: [] }, lead),
    /only the owner can change what done means/,
    "clearing is a change",
  );
  const kept = await w.call("goals.criteria.set", { goalId: goal.id, taskId: list, criteria: [{ text: "Every address verified twice" }, { text: "No duplicates" }] }, owner);
  assert.equal(kept.criteria.length, 2, "the owner may");
});

test("a change to the criteria of a piece that was met un-meets it; a change to one that was only part met keeps what was met (review C-2)", async () => {
  const { w, goal, taskId } = await started();
  await w.call("goals.criteria.check", { goalId: goal.id, taskId, index: 0, met: true }, owner);
  await w.call("goals.criteria.check", { goalId: goal.id, taskId, index: 1, met: true }, owner);
  // the same words again change nothing
  const same = await w.call("goals.criteria.set", { goalId: goal.id, taskId, criteria: [{ text: "Sent to every attendee" }, { text: "Nobody emailed twice" }] }, owner);
  assert.deepEqual(same.criteria.map((c: { met: boolean }) => c.met), [true, true]);
  const changed = await w.call("goals.criteria.set", { goalId: goal.id, taskId, criteria: [{ text: "Sent to every attendee" }, { text: "Nobody emailed twice, ever" }] }, owner);
  assert.deepEqual(changed.criteria.map((c: { met: boolean }) => c.met), [false, false], "met against other words, so open again");
  assert.equal(changed.criteria[0].metBy, undefined);
});

test("planning again writes no criteria for a piece whose work has started, and does not set it back to todo (review C-2b)", async () => {
  const { w, goal, taskId } = await started();
  // the owner clears what done means, then the work starts
  await w.call("goals.criteria.set", { goalId: goal.id, taskId, criteria: [] }, owner);
  w.db.run("UPDATE goals_task SET state = 'doing' WHERE task_id = ?", taskId);
  await w.call(
    "goals.plan",
    { goalId: goal.id, children: [{ ...step("reminder", "Remind Lab 7 attendees"), doneMeans: ["Looks fine to me"] }] },
    lead,
  );
  assert.equal((await piece(w, goal.id, taskId)).criteria, undefined, "the plan wrote no criteria for a started piece");
  assert.equal(
    (w.db.all("SELECT state FROM goals_task WHERE task_id = ?", taskId) as Array<{ state: string }>)[0]!.state,
    "doing",
    "and it is still being worked on",
  );
});

test("planning again still writes criteria for a piece that has not started and has none", async () => {
  const { w, goal, taskId } = await started();
  await w.call("goals.criteria.set", { goalId: goal.id, taskId, criteria: [] }, owner);
  await w.call(
    "goals.plan",
    { goalId: goal.id, children: [{ ...step("reminder", "Remind Lab 7 attendees"), doneMeans: ["Sent to every attendee"] }] },
    lead,
  );
  assert.deepEqual((await piece(w, goal.id, taskId)).criteria.map((c: { text: string }) => c.text), ["Sent to every attendee"]);
});
