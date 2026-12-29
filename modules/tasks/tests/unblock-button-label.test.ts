// Cards of a stopped agent made before 2.0 beta 22 tell the person to press "Done, continue". That stays the label of the unblock task's first action, the one that closes the task (tasks.act key "resolved") and
// lets the baton wake the agent. Newer cards bring their own labels (modules/engine/handlers/task-baton.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { KIND_ACTIONS } from "../handlers/state.ts";

test("the unblock task's first button is Done, continue, with the key the baton waits for", () => {
  assert.deepEqual(KIND_ACTIONS.unblock[0], { key: "resolved", label: "Done, continue", note: "optional" });
});
