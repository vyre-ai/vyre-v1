// Adding, removing and moving steps keeps the line unbroken.
import test from "node:test";
import assert from "node:assert/strict";
import { addStep, removeStep, moveStep, lastStep, canRemove } from "./step-graph.ts";
import type { Definition } from "./queries.ts";

const def = (): Definition => ({
  triggers: [{ key: "schedule" }],
  start: ["a"],
  nodes: [
    { id: "a", key: "records.find", input: {}, next: ["b"] },
    { id: "b", key: "send_email", input: {}, next: ["c"] },
    { id: "c", key: "stop", input: {} },
  ],
});
/** The order the engine would run them in. */
const line = (d: Definition): string[] => {
  const by = new Map(d.nodes.map((n) => [n.id, n]));
  const out: string[] = [];
  for (let n = by.get(d.start?.[0] ?? d.nodes[0]?.id ?? ""); n && out.length < 9; n = by.get(n.next?.[0] ?? "")) out.push(n.id);
  return out;
};

test("a new step goes where it was asked for, and the rest follows it", () => {
  const got = addStep(def(), "a", "wait");
  assert.deepEqual(line(got.def), ["a", got.id, "b", "c"]);
  assert.deepEqual(got.def.nodes.map((n) => n.id), ["a", got.id, "b", "c"]);
  assert.equal(lastStep(def()), "c");
  assert.deepEqual(line(addStep(def(), "c", "wait").def).slice(0, 3), ["a", "b", "c"]);
});

test("the first step of an empty automation starts it", () => {
  const got = addStep({ triggers: [], nodes: [] }, null, "wait");
  assert.deepEqual(got.def.start, [got.id]);
});

test("a removed step leaves no hole, first, middle or last", () => {
  assert.deepEqual(line(removeStep(def(), "a")), ["b", "c"]);
  assert.deepEqual(line(removeStep(def(), "b")), ["a", "c"]);
  assert.deepEqual(line(removeStep(def(), "c")), ["a", "b"]);
});

test("a step moves one place, and nothing else changes order", () => {
  assert.deepEqual(line(moveStep(def(), "b", -1)!), ["b", "a", "c"]);
  assert.deepEqual(line(moveStep(def(), "b", 1)!), ["a", "c", "b"]);
  assert.deepEqual(moveStep(def(), "b", 1)!.nodes.map((n) => n.id), ["a", "c", "b"]);
  assert.equal(moveStep(def(), "a", -1), null);
  assert.equal(moveStep(def(), "c", 1), null);
});

test("a step that splits into paths is not moved or removed, so no lane is left hanging", () => {
  const d = def();
  d.nodes[1] = { id: "b", key: "paths", input: {}, branches: [{ label: "Path 1", to: "c" }] };
  assert.equal(canRemove(d, "b"), false);
  assert.equal(removeStep(d, "b"), d);
  assert.equal(moveStep(d, "b", 1), null);
  assert.equal(moveStep(d, "a", 1), null);
});

/** a splits into two paths, b and c. `meets` sends both on to d. */
const forked = (meets: boolean): Definition => ({
  triggers: [{ key: "schedule" }],
  start: ["a"],
  nodes: [
    { id: "a", key: "paths", input: {}, branches: [{ label: "Path 1", to: "b" }, { label: "Path 2", to: "c" }], ...(meets ? { next: ["d"] } : {}) },
    { id: "b", key: "send_email", input: {}, ...(meets ? { next: ["d"] } : {}) },
    { id: "c", key: "wait", input: {}, ...(meets ? { next: ["d"] } : {}) },
    ...(meets ? [{ id: "d", key: "records.find", input: {} }] : []),
  ],
});
const node = (d: Definition, id: string) => d.nodes.find((n) => n.id === id)!;

test("a step added below paths that just end runs after whichever path was taken", () => {
  const got = addStep(forked(false), "a", "wait");
  assert.deepEqual(node(got.def, "b").next, [got.id]);
  assert.deepEqual(node(got.def, "c").next, [got.id]);
  assert.deepEqual(node(got.def, "a").next, [got.id]);
});

test("a step added below paths that meet goes where they meet", () => {
  const got = addStep(forked(true), "a", "wait");
  assert.deepEqual([node(got.def, "b").next, node(got.def, "c").next, node(got.def, "a").next], [[got.id], [got.id], [got.id]]);
  assert.deepEqual(node(got.def, got.id).next, ["d"]);
});

test("the last step is past the paths, and a path that stops on purpose stays stopped", () => {
  const d = forked(true);
  delete node(d, "a").next;
  assert.equal(lastStep(d), "d");
  const s = forked(false);
  node(s, "c").key = "stop";
  const got = addStep(s, "a", "wait");
  assert.equal(node(got.def, "c").next, undefined);
  assert.deepEqual(node(got.def, "b").next, [got.id]);
});

test("removing the only step of a path leaves no pointer to nothing", () => {
  const got = removeStep(forked(false), "c");
  assert.deepEqual(node(got, "a").branches, [{ label: "Path 1", to: "b" }]);
  assert.deepEqual(node(removeStep(forked(true), "c"), "a").branches?.map((b) => b.to), ["b", "d"]);
});

test("where two paths come together, no step is traded across, so one path never gets the other\x27s step", () => {
  const d = { nodes: [
    { id: "s", key: "paths", input: {}, branches: [{ when: "yes", to: "a" }, { when: "no", to: "b" }] },
    { id: "a", key: "x", input: {}, next: ["m"] },
    { id: "b", key: "x", input: {}, next: ["m"] },
    { id: "m", key: "x", input: {}, next: ["z"] },
    { id: "z", key: "x", input: {} },
  ], start: ["s"] } as unknown as Parameters<typeof moveStep>[0];
  assert.equal(moveStep(d, "m", -1), null);
  assert.equal(moveStep(d, "a", 1), null);
  assert.equal(moveStep(d, "b", 1), null);
  const down = moveStep(d, "m", 1)!;
  assert.deepEqual(down.nodes.filter((n) => n.next?.[0] === "z").map((n) => n.id).sort(), ["a", "b"]);
});
