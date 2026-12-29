// The words and the order of the Tasks list, and what the server is asked for it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { maps, placeOf, rowsOf } from "./live.ts";
import type { Row } from "./queries.ts";
import { canFinish, dueWord, found, sorted, stateWord } from "./rows.ts";

const NOW = Date.UTC(2026, 11, 17, 9);
const DAY = 86_400_000;
const row = (over: Partial<Row>): Row => ({ id: "t", kind: "work", title: "Call the bank", state: "todo", blocked: false, who: "me", by: "me", createdAt: NOW, updatedAt: NOW, yourTurn: false, ...over });

test("what waits for you stands first, then the soonest day, then the newest; finished ones go by when they ended", () => {
  const list = [row({ id: "old", createdAt: 1 }), row({ id: "new" }), row({ id: "later", due: NOW + 9 * DAY }), row({ id: "soon", due: NOW + DAY }), row({ id: "turn", createdAt: 1, yourTurn: true })];
  assert.deepEqual(sorted(list, []).mine.map((r) => r.id), ["turn", "soon", "later", "new", "old"]);
  assert.deepEqual(sorted([row({ id: "a", state: "done", updatedAt: 1, createdAt: 9 }), row({ id: "b", state: "canceled", updatedAt: 5, createdAt: 2 })], []).mine.map((r) => r.id), ["b", "a"]);
});

test("a task that is yours and given away stands once, with yours", () => {
  const both = sorted([row({ id: "x" })], [row({ id: "x" }), row({ id: "y" })]);
  assert.deepEqual([both.mine.length, both.given.map((r) => r.id)], [1, ["y"]]);
});

test("only your own open work can be ticked off", () => {
  assert.equal(canFinish(row({}), "me"), true);
  assert.equal(canFinish(row({ state: "doing" }), "me"), true);
  for (const no of [row({ who: "mira" }), row({ who: "" }), row({ kind: "approve" }), row({ kind: "answer" }), row({ state: "in_review" }), row({ state: "done" })]) assert.equal(canFinish(no, "me"), false);
  assert.equal(canFinish(row({ who: "" }), ""), false, "nobody is known yet");
});

test("a day is said in words; only a day that has gone by is late", () => {
  assert.deepEqual(dueWord(row({ due: NOW - 3_600_000 }), NOW, "UTC"), { text: "Due today", late: false });
  assert.deepEqual(dueWord(row({ due: NOW + DAY }), NOW, "UTC"), { text: "Due tomorrow", late: false });
  assert.equal(dueWord(row({ due: NOW - 3 * DAY }), NOW, "UTC")?.late, true);
  assert.equal(dueWord(row({ due: NOW - DAY, state: "done" }), NOW, "UTC"), null);
  assert.equal(dueWord(row({}), NOW, "UTC"), null);
});

test("a question is not said as work not started, and stuck work says so", () => {
  assert.equal(stateWord(row({ kind: "unblock" })), "Is stuck and needs help");
  assert.equal(stateWord(row({ kind: "answer" })), "Has a question");
  assert.equal(stateWord(row({ blocked: true })), "Waiting for other work");
  assert.equal(stateWord(row({ kind: "approve", state: "done" })), "Finished");
});

test("finding looks at the title and at the names", () => {
  const list = [row({ id: "a" }), row({ id: "b", title: "Order chairs", who: "agt" })];
  const names = (id: string): string => (id === "agt" ? "Mira" : "");
  assert.deepEqual(found(list, "BANK call", names).map((r) => r.id), ["a"]);
  assert.deepEqual(found(list, "mira", names).map((r) => r.id), ["b"]);
  assert.equal(found(list, " ", names).length, 2);
});

test("the server is asked for one part and one state, and its answer becomes rows", () => {
  const mine = maps.get!["tasks.mine"]!;
  assert.deepEqual([mine.cap, mine.input!({ done: false }), mine.input!({ done: true })], ["tasks.index", { scope: "mine" }, { scope: "mine", done: true }]);
  const [r] = rowsOf({ rows: [{ id: "t1", kind: "work", title: "A", state: "todo", assigned: { kind: "group", id: "grp_1" }, takenBy: "usr_2", createdBy: "usr_1", createdAt: 1, updatedAt: 2, yourTurn: true }] });
  assert.deepEqual([r!.who, r!.by, r!.yourTurn, "due" in r!], ["usr_2", "usr_1", true, false], "a team is not a person: who took it is");
  assert.deepEqual(rowsOf(null), []);
  const done = maps.act!["tasks.finish"]!;
  assert.deepEqual([done.cap, done.input!({ id: "t1" })], ["tasks.act", { taskId: "t1", action: "complete" }]);
});

test("a goal opens its own page, work with an agent opens the chat it is done in, and any other task shows its own words", () => {
  assert.deepEqual(placeOf({ task: { workerThread: "thr_1", summary: "S", assigned: { kind: "agent", id: "agt_1" } } }), { text: "S", open: { kind: "chat", id: "thr_1" } });
  assert.deepEqual(placeOf({ task: { id: "t1", source: { kind: "goal", id: "gol_1" }, threadId: "thr_1" } }).open, { kind: "goal", id: "gol_1" });
  assert.deepEqual(placeOf({ task: { why: "Because", threadId: "thr_empty", assigned: { kind: "person", id: "me" } } }), { text: "Because", open: null });
});
