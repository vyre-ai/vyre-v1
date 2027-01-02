// The line under a reply says what was done, and a step that touched a thing of ours opens it; one that did not is plain words (#ncmxjq4w).
import test from "node:test";
import assert from "node:assert/strict";
import { workedHead, workedLine, workedView } from "./work.ts";
import { foldLines, savedLines } from "./saved-steps.ts";
import { toolSaid } from "../../../../lib/tool-said.ts";
import { findAll, textOf } from "./vnode.ts";

const work = { secs: 240, steps: [{ title: "Read plan.md", did: "Done.", ref: "fil_abcdef123" }, { title: "Read notes.md", did: "Done." }, { title: "Ran a command", did: "Done." }, { title: "Searched the web", did: "Done." }] };

test("the line says what was done", () => {
  assert.equal(workedLine(work), "Worked 4 min: read 2 files, ran a command and 1 more");
});

test("only a step with something to open looks pressable", () => {
  const view = workedView("m1", work, true)!;
  const open = findAll(view, (n) => n.act === "open-ref");
  assert.equal(open.length, 1);
});

test("a step that did not work is marked in the opened list and not counted on the line", () => {
  const some = { secs: 240, steps: [{ title: "Ran a command", did: "It did not work.", failed: true as const }, { title: "Searched the web", did: "Done." }] };
  assert.equal(workedLine(some), "Worked 4 min: searched the web");
  assert.equal(findAll(workedHead("m1", { ...some, secs: 10 }, false)!, () => true).some((n) => textOf(n).includes("did not work")), false);
  assert.equal(findAll(workedView("m1", some, true)!, (n) => n.cls === "failed").length, 1);
});

test("no inner name of a tool is shown, also in a reply kept with one", () => {
  assert.equal(toolSaid("steps_keep", true).done, "Noted what is left to do");
  assert.equal(toolSaid("steps_keep", false).done, "Used a tool");
  const lines = savedLines({ steps: [{ say: "Used step keep", state: "done" }, { say: "Read an email", state: "done" }] }, []);
  assert.deepEqual(lines.map((l) => l.title), ["Noted what is left to do", "Read an email"]);
  assert.equal(workedLine({ secs: 60, steps: lines }), "Worked 1 min: read an email");
});

test("a quick command still shows its line; quick reading waits for the pointer", () => {
  const ran = { secs: 1, steps: [{ title: "Ran a command", did: "Done." }] };
  assert.equal(workedHead("m1", ran, false), null);
  assert.equal(textOf(findAll(workedView("m1", ran, false)!, (n) => n.cls === "workl")[0]!), "Worked 1 sec: ran a command");
  const read = { secs: 1, steps: [{ title: "Read plan.md", did: "Done." }] };
  assert.equal(workedView("m1", read, false), null);
  assert.notEqual(workedHead("m1", read, false), null);
});

test("steps done several times are counted once, and the search over everything has its own words", () => {
  const kept = { steps: [...Array(4).fill({ say: toolSaid("memory_search", true).done, state: "done" }), ...Array(2).fill({ say: toolSaid("search_query", true).done, state: "done" }), ...Array(2).fill({ say: "Read an email", state: "done" })] };
  const steps = foldLines(kept, savedLines(kept, []));
  assert.equal(workedLine({ secs: 10, steps }), "Worked 10 sec: searched memory 4 times, searched your workspace 2 times and 2 more");
  assert.equal(workedLine({ secs: 10, steps: steps.slice(2) }), "Worked 10 sec: read 2 emails");
});
