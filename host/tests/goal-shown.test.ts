import assert from "node:assert/strict";
import test from "node:test";
import { showsGoal } from "../src/seams/goal-shown.ts";

test("a part of a goal counts as reading it", () => {
  assert.equal(showsGoal("goals.progress", { progress: { value: 7 } }), true);
  assert.equal(showsGoal("goals.criteria.check", { taskId: "t", criteria: [] }), true);
  assert.equal(showsGoal("goals.ask", { asked: false, answer: "Yes, 7" }), true);
  assert.equal(showsGoal("goals.report", { posted: true, value: 0 }), true);
  assert.equal(showsGoal("goals.step", { state: "already_done", result: "Sent 7" }), true);
  assert.equal(showsGoal("goals.folder", { folderId: "fld_1", path: "Goals/Buy the firm" }), true);
});

test("an answer that only says it was done is not reading", () => {
  assert.equal(showsGoal("goals.ask", { asked: true, taskId: "t" }), false);
  assert.equal(showsGoal("goals.report", { posted: true, messageId: "m" }), false);
  assert.equal(showsGoal("goals.step", { state: "begun", idempotencyKey: "k" }), false);
  assert.equal(showsGoal("goals.board.add", { line: { text: "mine" } }), false);
  assert.equal(showsGoal("goals.plan", { tasks: [], drafted: 2 }), false);
});

test("an action nobody listed counts as reading", () => {
  assert.equal(showsGoal("goals.brand_new", { anything: 1 }), true);
  assert.equal(showsGoal("goals.brand_new", undefined), false);
});
