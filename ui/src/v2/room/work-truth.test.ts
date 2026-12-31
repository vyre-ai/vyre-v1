// What the log says about the work beside a chat: the rows, and the one line that is said when it is over.
import test from "node:test";
import assert from "node:assert/strict";
import { AWAY_WORD, DONE_WORD, doneLine, hasOpenWork, hasWorking, missingSentence, rowsOfTruth, truthOf, type WorkTruth } from "./work-truth.ts";

const truth = (more: Partial<WorkTruth> = {}): WorkTruth => ({
  at: 1000,
  now: false,
  done: false,
  missing: [],
  rows: [],
  plan: [],
  ...more,
});

const ROW = { kind: "agent", id: "a1", agentId: "sage", name: "Sage", state: "working", step: "Checking the prices", startedAt: 900 };

test("the server's answer is kept only when it has the shape the room knows", () => {
  assert.equal(truthOf(null), null);
  assert.equal(truthOf({ done: "yes", rows: [], missing: [] }), null);
  assert.equal(truthOf({ done: true }), null);
  const w = truthOf({ at: 5, now: false, done: true, missing: [], rows: [{ ...ROW, state: "done", startedAt: 1, endedAt: 4 }], plan: [] });
  assert.equal(w?.done, true);
  assert.equal(w?.rows[0]?.state, "done");
  assert.equal(truthOf({ done: true, missing: [], rows: [{ ...ROW, state: "flying" }], plan: [] }), null, "a state the room does not know is refused");
});

test("an answer that made nothing is never called done; finished work is named", () => {
  const answered = truth({ done: true, rows: [{ ...ROW, state: "done", startedAt: 1, endedAt: 4 }] });
  assert.equal(doneLine(answered), null, "a reply or a plan is not work that ended");
  const helper = { ...ROW, kind: "helper", id: "h1", name: "Price check", state: "done", startedAt: 1, endedAt: 4 };
  assert.equal(doneLine(truth({ done: true, rows: [helper] })), "All done: Price check.");
  const steps = ["List the clients", "Draft Ana", "Draft Bo", "Draft Cy"].map((text) => ({ text, state: "done" }));
  assert.equal(doneLine(truth({ done: true, plan: [{ agentId: "mira", steps }] })), "All done: List the clients, Draft Ana and 2 more.");
});

test("All done is said only when the log says done, with nothing missing", () => {
  const ran = { ...ROW, kind: "command", id: "c1", name: "npm test", state: "done", startedAt: 1, endedAt: 9000 };
  assert.equal(doneLine(truth({ done: true, rows: [ran] })), `${DONE_WORD}: npm test.`);
  assert.equal(doneLine(truth({ done: false, missing: [{ kind: "question", text: "Which price?" }] })), "Not done: a question is still open: Which price.");
  assert.equal(doneLine(truth({ done: false, missing: [{ kind: "failed", text: "Otto" }] })), "Not done: Otto failed.");
  assert.equal(doneLine(truth({ done: false, missing: [{ kind: "stopped", text: "A helper" }] })), "Not done: A helper was stopped.");
  assert.equal(doneLine(truth({ done: false, missing: [{ kind: "step", text: "Check the prices" }] })), "Not done: a step is not finished: Check the prices.");
});

test("when several things are open, the line names them, each once", () => {
  const line = doneLine(truth({ rows: [{ ...ROW, state: "failed" } as never], missing: [{ kind: "question", text: "Which price?" }, { kind: "stopped", text: "A helper" }, { kind: "question", text: "Which price?" }] }));
  assert.equal(line, "Not done: a question is still open: Which price?; A helper was stopped.");
  assert.match(missingSentence([{ kind: "unknown", text: "one row" }]), /some of the work could not be read \(one row\)/);
});

test("while a row still works or the server can not be reached, no end line is said", () => {
  const open = truth({ rows: [{ ...ROW, state: "working" } as never] });
  assert.equal(hasWorking(open), true);
  assert.equal(hasOpenWork(open), true);
  assert.equal(doneLine(truth({ done: true }), true), null, "an unreachable server says nothing about done");
  assert.equal(AWAY_WORD, "Can't reach the server. Nothing here is known to be running.");
});

test("the measured numbers are read field by field, and a shape the room does not know is left out", () => {
  const w = truthOf({ at: 5, now: false, done: true, missing: [], rows: [], plan: [], numbers: { agents: [{ agentId: "sage", speed: 12 }], accounts: [{ name: "Work", provider: "claude", agentIds: ["sage"], costMicros: 4200 }], othersBusy: [], computers: [] } });
  assert.equal(w?.numbers?.agents[0]?.speed, 12);
  assert.equal(w?.numbers?.accounts[0]?.costMicros, 4200);
  assert.equal(truthOf({ done: true, missing: [], rows: [], plan: [], numbers: "junk" })?.numbers, undefined);
});

test("rows from the log are the rows the room draws: a helper is named by its job, the number is what was written, a command runs in the background", () => {
  const w = truth({
    rows: [
      { ...ROW, state: "done", endedAt: 1000, tokensIn: 1200, tokensOut: 300, answer: { workedMs: 60, tokensIn: 1200, tokensOut: 300 } } as never,
      { kind: "helper", id: "h1", agentId: "sage", name: "Check the prices", state: "stopped", startedAt: 900, endedAt: 950 } as never,
      { kind: "command", id: "c1", name: "npm test", state: "working", startedAt: 900 } as never,
      { kind: "teammate", id: "t1", agentId: "otto", name: "Otto", state: "working", step: "Reading the deck", startedAt: 900 } as never,
    ],
  });
  const rows = rowsOfTruth(w, (id) => (id === "h1" ? "h1" : undefined), () => "#123456");
  assert.equal(rows[0]!.tokens, 300, "what was read again at every step is not in it");
  assert.equal(rows[0]!.worked, 60);
  assert.equal(rows[0]!.colour, "#123456");
  assert.equal(rows[1]!.name, "Check the prices");
  assert.equal(rows[1]!.title, "Check the prices");
  assert.equal(rows[1]!.doing, undefined, "the job is the name, so it is not said twice");
  assert.equal(rows[1]!.threadId, "h1");
  assert.equal(rows[2]!.doing, "Running in the background");
  assert.equal(rows[3]!.mate, true);
  assert.equal(rows[3]!.doing, "Reading the deck");
});
