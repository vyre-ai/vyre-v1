// The one line of state per thread (DESIGN-threads-data section E): the five examples of the design, then which rule wins when several apply.
import test from "node:test";
import assert from "node:assert/strict";
import { LINE_MAX, threadLine } from "./thread-line.ts";
import type { LineEntries, LineViewer } from "./thread-line.ts";

const MIN = 60_000;
const TZ = 420; // Phuket, UTC+7: all the times below are written as the viewer reads them
const at = (d: number, h: number, m = 0): number => Date.UTC(2026, 11, d, h, m) - TZ * MIN;
const NOW = at(17, 15);
const IVAN: LineViewer = { id: "usr_ivan", tzOffsetMin: TZ };
const none: LineEntries = { asks: [], turns: [], journal: [], waits: [], queued: [] };
const line = (e: Partial<LineEntries>, v: LineViewer = IVAN, now = NOW) => threadLine(deep({ ...none, ...e }), now, v);
const deep = <T>(x: T): T => structuredClone(x);

test("example 1: closed yesterday by a person", () => {
  assert.deepEqual(line({ closed: { at: at(16, 11), how: "person" } }), { line: "Done yesterday", kind: "done", at: at(16, 11) });
});

test("example 2: a plan waits for the viewer's OK, the last turn completed", () => {
  const r = line({
    asks: [{ of: "usr_ivan", ofName: "Ivan", what: "ok", at: at(17, 14) }],
    turns: [{ id: "trn_1", agent: "Otto", state: "started", at: at(17, 13) }, { id: "trn_1", agent: "Otto", state: "completed", at: at(17, 14) }],
  });
  assert.equal(r.line, "Waiting for your OK");
  assert.equal(r.kind, "asked");
});

test("example 3: a turn is running and says what it is doing", () => {
  const r = line({
    turns: [{ id: "trn_2", agent: "Otto", state: "started", at: at(17, 14, 40) }],
    journal: [{ turn: "trn_2", summary: "writing 6 creatives", at: at(17, 14, 50) }],
  });
  assert.equal(r.line, "Otto is writing 6 creatives");
  assert.equal(r.kind, "running");
  assert.equal(r.at, at(17, 14, 40));
});

test("example 4: the latest turn failed on a usage limit that lifts at 7 PM", () => {
  const r = line({
    turns: [{ id: "trn_3", agent: "Otto", state: "failed", at: at(17, 14), code: "rate_limited", resetsAt: at(17, 19), provider: "Claude" }],
  });
  assert.equal(r.line, "Stopped: Claude is at its limit until 7 PM");
  assert.equal(r.kind, "stopped");
});

test("example 5: a parked turn waits for the build, no block", () => {
  const r = line({ waits: [{ cause: "the build", at: at(17, 12) }] });
  assert.deepEqual([r.line, r.kind], ["Waiting for the build", "waiting"]);
});

test("rule 6: the last message is Alina's, two hours ago", () => {
  assert.equal(line({ lastMessage: { name: "Alina", at: at(17, 13) } }).line, "Alina replied 2 hours ago");
  assert.equal(line({ lastMessage: { name: "Alina", at: NOW - 30_000 } }).line, "Alina replied just now");
  assert.equal(line({ lastMessage: { name: "Alina", at: NOW - 61 * MIN } }).line, "Alina replied 1 hour ago");
});

test("rule 6: a thread quiet for a day says since when, and an empty one says so", () => {
  assert.equal(line({ lastMessage: { name: "Alina", at: at(16, 9) } }).line, "Quiet since yesterday");
  assert.equal(line({ lastMessage: { name: "Alina", at: at(12, 9) } }).line, "Quiet since Saturday");
  assert.equal(line({ lastMessage: { name: "Alina", at: at(1, 9) } }).line, "Quiet since 1 Dec");
  assert.equal(line({}).line, "No messages yet");
});

test("done beats everything below it", () => {
  const r = line({
    closed: { at: at(17, 9), how: "work_done" },
    asks: [{ of: "usr_ivan", what: "ok", at: at(17, 10) }],
    turns: [{ id: "t", agent: "Otto", state: "started", at: at(17, 10) }],
  });
  assert.equal(r.kind, "done");
  assert.equal(r.line, "Done today");
});

test("a person asked beats a failed turn and a running one; the viewer's own ask comes first", () => {
  const turns = [{ id: "t", agent: "Otto", state: "failed" as const, at: at(17, 10), code: "turn_timeout" }];
  assert.equal(line({ asks: [{ of: "usr_alina", ofName: "Alina", what: "answer", at: at(17, 11) }], turns }).line, "Waiting for Alina");
  const both = [
    { of: "usr_alina", ofName: "Alina", what: "ok" as const, at: at(17, 11) },
    { of: "usr_ivan", ofName: "Ivan", what: "answer" as const, at: at(17, 12) },
  ];
  assert.equal(line({ asks: both }).line, "Waiting for your answer");
  assert.equal(line({ asks: both }, { id: "usr_leo", tzOffsetMin: TZ }).line, "Waiting for Alina");
  assert.equal(line({ asks: [{ what: "ok", at: at(17, 11) }] }).line, "Waiting for someone");
});

test("a failed turn stops the thread unless a turn started after it, or another is still running", () => {
  const failed = { id: "a", agent: "Otto", state: "failed" as const, at: at(17, 10), code: "no_account" };
  assert.equal(line({ turns: [failed] }).line, "Stopped: no account is signed in");
  const retry = [{ id: "a", agent: "Otto", state: "started" as const, at: at(17, 9) }, failed, { id: "b", agent: "Otto", state: "started" as const, at: at(17, 11) }];
  assert.equal(line({ turns: retry }).line, "Otto is working", "a later start is running again, with no journal line yet");
  const other = [{ id: "r", agent: "Mia", state: "started" as const, at: at(17, 9) }, failed];
  assert.equal(line({ turns: other }).line, "Mia is working", "another agent is still running");
  const end = [...other, { id: "r", agent: "Mia", state: "completed" as const, at: at(17, 9, 30) }];
  assert.equal(line({ turns: end }).kind, "stopped");
});

test("a stop by the viewer says so; any other cancel is just cancelled; an unknown code is plain", () => {
  const c = { id: "c", agent: "Otto", state: "cancelled" as const, at: at(17, 10) };
  assert.equal(line({ turns: [{ ...c, stoppedBy: "usr_ivan" }] }).line, "Stopped: you stopped it");
  assert.equal(line({ turns: [c] }).line, "Stopped: it was cancelled");
  assert.equal(line({ turns: [{ ...c, state: "failed", code: "weird" }] }).line, "Stopped: something went wrong");
  assert.equal(line({ turns: [{ ...c, state: "failed", code: "rate_limited" }] }).line, "Stopped: The model is at its limit");
  assert.equal(line({ turns: [{ ...c, state: "failed", code: "rate_limited", resetsAt: at(18, 7), provider: "Claude" }] }).line, "Stopped: Claude is at its limit until tomorrow 7 AM");
});

test("running: two agents, many agents, and the journal of another turn is not used", () => {
  const s = (id: string, agent: string) => ({ id, agent, state: "started" as const, at: at(17, 14) });
  assert.equal(line({ turns: [s("1", "Otto"), s("2", "Mia")] }).line, "Otto and Mia are working");
  assert.equal(line({ turns: [s("1", "Otto"), s("2", "Mia"), s("3", "Dex")] }).line, "Otto and 2 others are working");
  assert.equal(line({ turns: [s("1", "Otto")], journal: [{ turn: "old", summary: "reading", at: at(17, 14) }] }).line, "Otto is working");
});

test("a running turn beats a wait and a queue; a wait beats a queue; a queue beats the last message", () => {
  const run = [{ id: "1", agent: "Otto", state: "started" as const, at: at(17, 14) }];
  assert.equal(line({ turns: run, waits: [{ cause: "the build" }] }).kind, "running");
  assert.equal(line({ waits: [{ cause: "the build" }], queued: [{ agent: "Mia" }] }).line, "Waiting for the build");
  assert.equal(line({ queued: [{ agent: "Mia" }], lastMessage: { name: "Alina", at: at(17, 14) } }).line, "Mia is next");
});

test("a line is cut at the limit, whatever the outside words say, and the input is not changed", () => {
  const long = "x".repeat(200);
  const r = line({ turns: [{ id: "1", agent: "Otto", state: "started", at: at(17, 14) }], journal: [{ turn: "1", summary: long, at: at(17, 14) }] });
  assert.equal(r.line.length, LINE_MAX);
  assert.ok(r.line.endsWith("…"));
  const e: LineEntries = Object.freeze({ ...none, waits: Object.freeze([{ cause: "the build" }]) as never });
  assert.equal(threadLine(e, NOW, IVAN).line, "Waiting for the build");
});

test("the viewer's own time decides the day", () => {
  const e = { closed: { at: Date.UTC(2026, 11, 16, 20, 0), how: "person" as const } }; // 3 AM on the 17th in Phuket, still the 16th in UTC
  assert.equal(line(e).line, "Done today");
  assert.equal(line(e, { id: "usr_ivan", tzOffsetMin: 0 }).line, "Done yesterday");
});

test("a turn a full AI plan stopped waits and says when it goes on; without that time it is stopped as before", () => {
  const t = { id: "a", agent: "Otto", state: "failed" as const, at: at(17, 14), code: "provider.rate_limited" };
  const r = line({ turns: [{ ...t, waitsUntil: at(17, 19) }] });
  assert.deepEqual([r.line, r.kind], ["AI plan is full, goes on at 7 PM", "waiting"]);
  assert.equal(line({ turns: [{ ...t, waitsUntil: at(17, 14, 59) }] }).line, "AI plan is full, goes on soon");
  assert.equal(line({ turns: [t] }).kind, "stopped");
});

test("a turn a goal's budget stopped waits for more budget, with no time it could promise", () => {
  const t = { id: "a", agent: "Otto", state: "failed" as const, at: at(17, 14), code: "engine.goal_budget" };
  const r = line({ turns: [{ ...t, waitsUntil: at(17, 19) }] });
  assert.deepEqual([r.line, r.kind], ["Budget used up, waits for more", "waiting"]);
  assert.equal(line({ turns: [t] }).line, "Stopped: the goal's budget is used up");
});

test("a turn that waits for other work to let the goal's budget go says that, and not that the AI plan is full", () => {
  const t = { id: "a", agent: "Otto", state: "failed" as const, at: at(17, 14), code: "engine.goal_budget_busy" };
  const r = line({ turns: [{ ...t, waitsUntil: at(17, 15) }] });
  assert.deepEqual([r.line, r.kind], ["Waits for other work to finish", "waiting"]);
});

test("a turn stopped by the pause of all AI waits, and says AI is paused", () => {
  const t = { id: "a", agent: "Otto", state: "failed" as const, at: at(17, 14), code: "engine.ai_paused" };
  const r = line({ turns: [{ ...t, waitsUntil: at(17, 19) }] });
  assert.deepEqual([r.line, r.kind], ["AI is paused in this Space", "waiting"]);
  assert.equal(line({ turns: [t] }).line, "Stopped: AI is paused in this Space");
});
