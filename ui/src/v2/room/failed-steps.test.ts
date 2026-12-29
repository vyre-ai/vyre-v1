// A finished reply says on its own line that some of its steps did not work, so nobody has to open the list to find out.
import assert from "node:assert/strict";
import { test } from "node:test";
import { findAll, textOf, type VNode } from "./vnode.ts";
import { foldLines, savedLines } from "./saved-steps.ts";
import type { Worked } from "./queries.ts";
import { workedHead, workedLine, workedView } from "./work.ts";

const step = (say: string, state: string) => ({ say, state, kind: "tool", ms: 1000 });
const work = (secs: number, ...states: string[]): Worked => {
  const row = { steps: states.map((s, i) => step("Read page " + i, s)) };
  return { secs, steps: foldLines(row, savedLines(row, [])) };
};

test("the line counts the steps that did not work, and says nothing when all did", () => {
  assert.equal(workedLine(work(240, "done", "failed")), "Worked 4 min, 1 step did not work");
  assert.equal(workedLine(work(240, "failed", "done", "failed")), "Worked 4 min, 2 steps did not work");
  assert.equal(workedLine(work(240, "done", "stopped", "waiting")), "Worked 4 min");
});

test("long work says it on its line, and the opened step is marked", () => {
  const v = workedView("m", work(240, "done", "failed"), true) as VNode;
  assert.match(textOf(findAll(v, (n) => n.tag === "button")[0] as VNode), /1 step did not work/);
  assert.deepEqual(findAll(v, (n) => n.tag === "li").map((n) => String(n.cls ?? "")), ["", "failed"]);
});

test("quick work with a failed step is in sight without pointing at it; without one it stays out of the way", () => {
  const bad = workedHead("m", work(3, "failed"), false) as VNode;
  assert.equal(textOf(bad), "Worked 3 sec, 1 step did not work");
  assert.doesNotMatch(String(bad.cls), /quick/);
  assert.match(String((workedHead("m", work(3, "done"), false) as VNode).cls), /quick/);
});

test("a reply saved before steps were kept counts its failed tool calls the same way", () => {
  const steps = savedLines({}, [{ id: "a", title: "Ran a command", sub: "", state: "done", ok: false }, { id: "b", title: "Read a file", sub: "", state: "done", ok: true }]);
  assert.equal(workedLine({ secs: 60, steps }), "Worked 1 min, 1 step did not work");
});
