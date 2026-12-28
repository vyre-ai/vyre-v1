import assert from "node:assert/strict";
import { test } from "node:test";
import { dockView, doneLine, workPanel, type WorkRun } from "./dock.ts";
import { h, type VNode } from "./vnode.ts";

const run = (over: Partial<WorkRun> = {}): WorkRun => ({ id: "agt_1", by: "agt_1", name: "Mira", face: h("span"), colour: "#000000", state: "working", now: "Reading the files", secs: 90, flow: [], mayStop: true, said: () => "You", ...over });

const all = (n: VNode | string | null): VNode[] => (!n || typeof n === "string" ? [] : [n, ...n.children.flatMap(all)]);
const text = (n: VNode | string | null): string => (!n ? "" : typeof n === "string" ? n : n.children.map(text).join(""));
const byClass = (n: VNode | null, cls: string): VNode[] => all(n).filter((x) => x.cls?.split(" ").includes(cls));

test("each agent at work has its own line and its own Stop", () => {
  const dock = dockView([run(), run({ id: "agt_2", by: "agt_2", name: "Otto", state: "waiting" }), run({ id: "agt_3", by: "agt_3", state: "done" })], null);
  assert.equal(byClass(dock, "wk-line").length, 2);
  assert.deepEqual(byClass(dock, "wk-stop").map((x) => x.data?.["id"]), ["agt_1", "agt_2"]);
  assert.equal(dockView([run({ state: "done" })], null), null);
});

test("Stop shows only to someone who may stop", () => {
  assert.equal(byClass(dockView([run({ mayStop: false })], null), "wk-stop").length, 0);
});

test("the ticking time is not read out again and again", () => {
  const dock = dockView([run()], null);
  const said = all(dock).filter((x) => x.attrs?.["role"] === "status");
  assert.equal(said.length, 1);
  assert.equal(text(said[0]!), "MiraReading the files");
});

test("finished work folds into one line that opens the same view", () => {
  const line = doneLine("agt_1", 720, 9);
  assert.equal(text(line), "Worked 12 min, 9 steps");
  assert.equal(line.act, "work-open");
  assert.equal(text(doneLine("agt_1", 0, 1)), "Worked, 1 step");
});

test("the view keeps the order of what happened and works with no thinking at all", () => {
  const panel = workPanel(run({ flow: [{ k: "step", id: "a", label: "Searched the files", state: "done" }, { k: "step", id: "b", label: "Opening the sheet", state: "failed" }] }));
  assert.equal(byClass(panel, "wk-thought").length, 0);
  assert.deepEqual(byClass(panel, "wk-step").map(text), ["Searched the files", "Opening the sheetFailed"]);
});

test("two pieces of work by one agent have their own lines, and Stop names which", () => {
  const dock = dockView([run({ id: "trn_a" }), run({ id: "trn_b" })], "trn_b");
  assert.deepEqual(byClass(dock, "wk-stop").map((x) => x.data?.["id"]), ["trn_a", "trn_b"]);
  assert.deepEqual(byClass(dock, "wk-open").map((x) => x.attrs?.["aria-expanded"]), ["false", "true"]);
});

test("Move to background shows on a line only while one of our own commands runs, and names the agent", () => {
  const cmd = { k: "step" as const, id: "s1", label: "Running a command", state: "live" as const, cmd: true as const };
  const { cmd: _ours, ...other } = cmd;
  const moves = (over: Partial<WorkRun>) => byClass(dockView([run({ mayMove: true, ...over })], null), "wk-move");
  assert.deepEqual(moves({ flow: [cmd] }).map((x) => [x.act, x.data?.["agent"]]), [["queued-move", "agt_1"]]);
  assert.equal(moves({ flow: [other] }).length, 0, "a command of another tool can not move");
  assert.equal(moves({ flow: [{ ...cmd, state: "done" }] }).length, 0);
  assert.equal(moves({ flow: [cmd], mayMove: false }).length, 0, "not where nothing could stop it afterwards");
  assert.equal(moves({ flow: [cmd], mayStop: false }).length, 0, "a guest may not");
});

test("Stop on work in the replies goes to the replies", () => {
  const dock = dockView([run({ thread: "thr_r" }), run({ id: "agt_2", by: "agt_2" })], null);
  assert.deepEqual(byClass(dock, "wk-stop").map((x) => x.data?.["thread"]), ["thr_r", undefined]);
});

test("a command that goes on in the background has its own line and Stop, also when no agent is at work", () => {
  const left = (over = {}) => ({ id: "run_1", name: "Mira", face: h("span"), began: 1, secs: 95, mayStop: true, ...over });
  const dock = dockView([], null, [left(), left({ id: "run_2", mayStop: false })]);
  assert.equal(byClass(dock, "wk-left").length, 2);
  assert.deepEqual(byClass(dock, "wk-stop").map((x) => [x.act, x.data?.["id"]]), [["bg-stop", "run_1"]]);
  assert.match(text(dock), /MiraRunning in the background1 min/);
});
