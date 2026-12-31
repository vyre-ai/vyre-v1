// The line under a reply says what was done, and a step that touched a thing of ours opens it; one that did not is plain words (#ncmxjq4w).
import test from "node:test";
import assert from "node:assert/strict";
import { workedLine, workedView } from "./work.ts";
import { findAll } from "./vnode.ts";

const work = { secs: 240, steps: [{ title: "Read plan.md", did: "Done.", ref: "fil_abcdef123" }, { title: "Read notes.md", did: "Done." }, { title: "Ran a command", did: "Done." }, { title: "Searched the web", did: "Done." }] };

test("the line says what was done", () => {
  assert.equal(workedLine(work), "Worked 4 min: read 2 files, ran a command and 1 more");
});

test("only a step with something to open looks pressable", () => {
  const view = workedView("m1", work, true)!;
  const open = findAll(view, (n) => n.act === "open-ref");
  assert.equal(open.length, 1);
});
