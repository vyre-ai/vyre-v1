// @reads /generated/registry.json
// The words agents work by change only together with the note of whose word they are (modules/engine/word.ts). An edit that is refused, or whose note fails, leaves the words as they were.
import test from "node:test";
import assert from "node:assert/strict";
import { DAY, T0, labGoal, step, world } from "../fixtures/world.ts";
import { READS } from "../handlers/words-touched.ts";
import { readFileSync } from "node:fs";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const planOf = (w: Any, id: string): string[] =>
  JSON.parse(w.db.all("SELECT result FROM goals_step WHERE goal_id = ? AND step_id = 'draft:plan'", id)[0].result).map((c: Any) => c.title);
const titleOf = (w: Any, id: string): string => w.db.all("SELECT title FROM goals_goal WHERE id = ?", id)[0].title;

test("an edit changes neither the title nor the drafted plan when it is refused, or when whose word it is could not be noted", async () => {
  let fails = false;
  let noted = 0;
  const w: Any = world({
    count: 10,
    fakes: {
      "host.hook.call.engine.set_word": () => {
        noted++;
        if (fails) throw new Error("the disk is full");
        return {};
      },
    },
  });
  const { goal } = await w.call("goals.create", labGoal({ start: false, plan: [step("a", "Remind Lab 7")] }));
  const was = titleOf(w, goal.id);
  const edit = { goalId: goal.id, title: "Another title", plan: [step("a", "Send all of it away")] };

  await assert.rejects(w.call("goals.update", { ...edit, deadline: T0 - DAY }), /deadline has passed/);
  assert.deepEqual([titleOf(w, goal.id), planOf(w, goal.id)], [was, ["Remind Lab 7"]]);

  fails = true;
  const before = noted;
  await assert.rejects(w.call("goals.update", edit), /disk is full/);
  assert.equal(noted, before + 1);
  assert.deepEqual([titleOf(w, goal.id), planOf(w, goal.id)], [was, ["Remind Lab 7"]]);

  fails = false;
  await w.call("goals.update", edit);
  assert.deepEqual([titleOf(w, goal.id), planOf(w, goal.id)], ["Another title", ["Send all of it away"]]);
});

test("whoever changes what a goal says is asked about first, and nothing changes when that could not be noted", async () => {
  let fails = false;
  let told: string[][] = [];
  const w: Any = world({
    count: 10,
    fakes: {
      "host.hook.call.engine.touch_word": (i: Any) => {
        if (fails) throw new Error("the disk is full");
        told.push((i.input ?? i).ids);
        return {};
      },
    },
  });
  const { goal } = await w.call("goals.create", labGoal({ start: false, plan: [step("a", "Remind Lab 7")] }));
  assert.deepEqual(told, []);
  await w.call("goals.step", { goalId: goal.id, stepId: "sort", title: "Sort the list" });
  assert.deepEqual(told, [[goal.id]]);
  await w.call("goals.get", { goalId: goal.id });
  await assert.rejects(w.call("goals.step", { goalId: goal.id, stepId: "x", title: "x" }, { id: "usr_stranger", kind: "person", origin: "user" }));
  assert.deepEqual(told, [[goal.id]], "a read, or somebody who can not see it, changes nothing");
  fails = true;
  const was = titleOf(w, goal.id);
  await assert.rejects(w.call("goals.update", { goalId: goal.id, title: "Send it all away" }), /disk is full/);
  assert.equal(titleOf(w, goal.id), was);
});

test("only actions that read are left out of the question whose word a goal still is", () => {
  const { capabilities } = JSON.parse(readFileSync(new URL("../../../generated/registry.json", import.meta.url), "utf8")) as Any;
  for (const cap of READS) assert.equal(capabilities.find((c: Any) => c.name === cap)?.effects, "read", cap);
});
