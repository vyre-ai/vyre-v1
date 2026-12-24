// The host binding of K9: the project is taken from the thread once, at reserve time, and stamped on the cost row. Moving a chat out of its project while a step runs does not lower the project's used figure
// (b3 K9 question 4).
import test from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../../kernel/src/clock/index.ts";
import { createStepBudget } from "../src/daemon/step-budget.ts";

const M = 1_000_000;

function world() {
  const threadProject = new Map<string, string | null>([["thr_1", "prj_a"]]);
  const rows: { project: string | null; micros: number }[] = [];
  const usedOf = (scope: string): number =>
    rows.filter((r) => scope === "space" || (r.project !== null && scope === `project:${r.project}`)).reduce((n, r) => n + r.micros, 0);
  const sb = createStepBudget({
    clock: createTestClock(),
    projectOfThread: (t) => (t === undefined ? null : (threadProject.get(t) ?? null)),
    source: {
      used: (s) => rows.filter((r) => (s === "space" ? true : r.project !== null && s === `project:${r.project}`)).reduce((n, r) => n + r.micros, 0),
      limit: (s) => (s === "project:prj_a" ? 100 * M : null),
    },
  });
  return { sb, threadProject, rows, usedOf };
}

test("a step is charged to the project its thread was in when it began, even if the chat moves out mid-run", async () => {
  const w = world();
  const step = await w.sb.reserve({ thread: "thr_1", ceilingMicros: 40 * M });
  assert.ok(step.ok);
  assert.equal(step.project, "prj_a");
  w.threadProject.set("thr_1", null); // the chat is moved out of its project while the step runs
  await step.settle(40 * M, (micros, project) => void w.rows.push({ project, micros }));
  assert.deepEqual(w.rows, [{ project: "prj_a", micros: 40 * M }], "the cost row carries the project from reserve time");
  assert.equal(w.usedOf("project:prj_a"), 40 * M, "the project's used figure did not go down");
});

test("after the move, the next step in that chat counts against the Space only, and the project's cap still sees what was spent before", async () => {
  const w = world();
  const first = await w.sb.reserve({ thread: "thr_1", ceilingMicros: 90 * M });
  assert.ok(first.ok);
  await first.settle(90 * M, (micros, project) => void w.rows.push({ project, micros }));
  w.threadProject.set("thr_1", null);
  const next = await w.sb.reserve({ thread: "thr_1", ceilingMicros: 50 * M });
  assert.ok(next.ok);
  assert.equal(next.project, null);
  assert.equal(w.usedOf("project:prj_a"), 90 * M);
  // a step still in the project is refused: 90 used + 20 > 100
  w.threadProject.set("thr_2", "prj_a");
  const other = await w.sb.reserve({ thread: "thr_2", ceilingMicros: 20 * M });
  assert.equal(other.ok, false);
});

test("a thread outside any project reserves against the Space", async () => {
  const w = world();
  const r = await w.sb.reserve({ thread: undefined, ceilingMicros: 5 * M });
  assert.ok(r.ok);
  assert.equal(r.project, null);
});

test("K9-9: a thread whose project is undefined throws; only an explicit null means the Space", async () => {
  const sb = createStepBudget({
    clock: createTestClock(),
    projectOfThread: () => undefined as never,
    source: { used: () => 0, limit: () => 100 * M },
  });
  await assert.rejects(sb.reserve({ thread: "thr_unknown", ceilingMicros: 5 * M }), /explicit null/);
});
