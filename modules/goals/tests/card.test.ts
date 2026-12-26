// What a card on Home draws for a goal, from goals.list: who works on it, the number's readings, the state in a word, what is happening now, the open ask and the money.
import test from "node:test";
import assert from "node:assert/strict";
import { ALINA, DAY, HELPER, LEAD, OWNER, T0, labGoal, lead, owner, step, world } from "../fixtures/world.ts";
import { stopsOf } from "../handlers/card-facts.ts";

const line = async (w: ReturnType<typeof world>, id: string) =>
  ((await w.call("goals.list", { scope: "mine" }, owner)).goals as Array<Record<string, any>>).find((g) => g.id === id)!; // eslint-disable-line @typescript-eslint/no-explicit-any // standard-ok: test reads a loose answer

test("a started goal says what state it is in, never Draft, and lists who works on it", async () => {
  const w = world({ count: 120 });
  const { goal } = await w.call("goals.create", labGoal({ plan: [step("reminder", "Remind Lab 7 attendees")] }));
  const l = await line(w, goal.id);
  assert.notEqual(l.state, "Draft");
  assert.match(l.state, /^(Running|On pace|Behind|Too early to call)$/);
  const seats = l.team.map((x: { kind: string; id: string }) => `${x.kind}:${x.id}`);
  assert.deepEqual(seats.sort(), [`agent:${HELPER}`, `agent:${LEAD}`, `person:${ALINA}`, `person:${OWNER}`].sort());
});

test("a drafted goal says Draft until its owner starts it", async () => {
  const w = world({ count: 120 });
  const { goal } = await w.call("goals.create", labGoal({ start: false }), lead);
  assert.equal(goal.status, "draft");
  assert.equal((await line(w, goal.id)).state, "Draft");
});

test("the trend is the readings of the number in order, and the pace is on a straight line to the target", async () => {
  const w = world({ count: 120 });
  const { goal } = await w.call("goals.create", labGoal({ plan: [step("reminder", "Remind Lab 7 attendees")] }));
  w.tick(DAY);
  await w.call("goals.progress", { goalId: goal.id, refresh: true }, owner);
  const l = await line(w, goal.id);
  assert.ok(l.trend.length >= 1);
  assert.ok(l.trend.every((r: { at: number; value: number }, i: number, a: Array<{ at: number }>) => typeof r.value === "number" && (i === 0 || r.at >= a[i - 1]!.at)));
  assert.equal(l.trend.at(-1).value, 120);
  assert.equal(l.pace, "behind", "120 of 300 a day in of four is under the straight line");
  assert.equal(l.state, "Too early to call", "one day of readings is not a verdict");
});

test("the card gets the line its word was judged against, at its first and its last reading", async () => {
  const w = world({ count: 120 });
  const { goal } = await w.call("goals.create", labGoal({ plan: [step("reminder", "Remind Lab 7 attendees")] }));
  w.tick(DAY);
  await w.call("goals.progress", { goalId: goal.id, refresh: true }, owner);
  const l = await line(w, goal.id);
  assert.equal(l.expected.length, 2);
  assert.ok(l.expected[1] > l.expected[0], "the line climbs toward the target");
});

test("now is the latest thing that happened, in words, and never bookkeeping", async () => {
  const w = world({ count: 120 });
  const { goal } = await w.call("goals.create", labGoal({ plan: [step("reminder", "Remind Lab 7 attendees")] }));
  await w.call("goals.report", { goalId: goal.id, summary: "Sent the first reminder to 80 attendees." }, lead);
  const l = await line(w, goal.id);
  assert.ok(typeof l.now === "string" && l.now.length > 0);
  assert.doesNotMatch(l.now, /usr_|agt_/, "no id in the sentence");
});

test("the question is the open ask that needs a person, and it goes when answered; the money is the goal's own spend", async () => {
  const w = world({ count: 120 });
  const { goal } = await w.call("goals.create", labGoal({ plan: [step("reminder", "Remind Lab 7 attendees")] }));
  assert.equal((await line(w, goal.id)).question, undefined);
  await w.call("goals.ask", { goalId: goal.id, decision: "price", question: "Should the reminder name a price?", options: ["Yes", "No"] }, lead);
  const l = await line(w, goal.id);
  assert.equal(l.question.text, "Should the reminder name a price?");
  assert.match(l.state, /^(Needs you|Waiting|Running|On pace|Behind|Too early to call)$/);
  assert.equal(typeof l.spentMicros, "number");
});

test("the card gets the goal's budget, so money reads as spent of it", async () => {
  const w = world({ count: 120 });
  const { goal } = await w.call("goals.create", labGoal({ budget: { spendMicros: 600_000_000 } }));
  assert.equal((await line(w, goal.id)).budgetMicros, 600_000_000);
});

test("the card gets when the goal started, its finish line, its stages and the work of the last 14 days", async () => {
  const w = world({ count: 120 });
  const checklist = { kind: "checklist", line: "Ready for the move", items: [{ id: "a", text: "Lease", done: true }, { id: "b", text: "Plans", done: false }, { id: "c", text: "Movers", done: false }] };
  const { goal } = await w.call("goals.create", labGoal({ finish: checklist }));
  const made = T0;
  w.tick(2 * DAY);
  await w.call("goals.report", { goalId: goal.id, summary: "Compared two offers." }, lead);
  const l = await line(w, goal.id);
  assert.equal(l.from, made);
  assert.deepEqual(l.finish, { kind: "checklist", line: "Ready for the move" });
  assert.deepEqual(l.stops, { done: 0, total: 3, what: "stages", now: "Lease" });
  assert.equal(l.days.length, 14);
  assert.ok(l.days[13] >= 1, "today has the report");
  assert.ok(l.days[11] >= 1, "the day it was made has its own count");
  assert.equal(l.days[12], 0);
  assert.equal(l.days[0], 0);
});

test("a number goal says which way is better; with no stages the card counts its tasks, and one task is no row of stops", async () => {
  const w = world({ count: 120 });
  const two = await w.call("goals.create", labGoal({ plan: [step("reminder", "Remind Lab 7 attendees"), step("list", "Make the list")] }));
  const one = await w.call("goals.create", labGoal({ title: "One thing", plan: [step("reminder", "Remind Lab 7 attendees")] }));
  const l = await line(w, two.goal.id);
  assert.equal(l.finish.kind, "number");
  assert.equal(l.finish.source, undefined);
  assert.deepEqual(l.stops, { done: 0, total: 2, what: "tasks" });
  assert.equal((await line(w, one.goal.id)).stops, undefined);
});

test("stages that are ticked are passed, and the card names the next open one", () => {
  const g = { finish: { kind: "checklist", line: "Move", items: [{ id: "a", text: "Lease", done: true }, { id: "b", text: "Plans" }] } } as unknown as Parameters<typeof stopsOf>[0];
  assert.deepEqual(stopsOf(g, { done: 0, total: 0 }), { done: 1, total: 2, what: "stages", now: "Plans" });
});
