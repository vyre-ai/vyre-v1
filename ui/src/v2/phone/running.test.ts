// The phone\x27s list of automations never says all is fine over one that did not work.
import test from "node:test";
import assert from "node:assert/strict";
import { viewRunning } from "./running.ts";
import type { Board, Loop } from "../run/types.ts";

const board = (last: string, paused = false): Board => ({
  projects: [{ id: "mine", n: "Mine", num: "", lead: "" }],
  loops: [{ id: "a", p: "mine", n: "Send the report", when: "Daily", last, next: "Tomorrow", paused } as Loop],
  agents: [],
  templates: [],
  fail: null,
});

test("a failed or stopped last run is not called fine", () => {
  assert.doesNotMatch(viewRunning(board("Failed")), /All fine/);
  assert.doesNotMatch(viewRunning(board("Stopped")), /All fine/);
  assert.match(viewRunning(board("Succeeded")), /1 running\. All fine\./);
});
