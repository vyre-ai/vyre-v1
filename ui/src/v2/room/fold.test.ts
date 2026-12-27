import { test } from "node:test";
import assert from "node:assert/strict";
import { holdFold } from "./fold.ts";

/** A chat as a redraw changes it: before, a reply being written on its line; after, what `after` says. */
function chat(still: boolean, after: { live?: boolean; agent?: string; height?: number; beside?: boolean }, phone = false) {
  const eased: unknown[] = [];
  let done = false;
  // the computer's rows name their agent in data-agent; the phone's in data-by while written and data-k once saved
  const named = (key: string, id: string): Record<string, string> => ({ [key]: id });
  const live = { offsetHeight: 91, dataset: named(phone ? "by" : "agent", "mira"), querySelector: (s: string) => (s === ".run" ? {} : null) };
  const saved = {
    offsetHeight: after.height ?? 52,
    dataset: named(phone ? "k" : "agent", after.agent ?? "mira"),
    animate: (k: { marginBottom: string }[], o: { duration: number }) => void eased.push([k[0]?.marginBottom, k[1]?.marginBottom, o.duration]),
  };
  const other = { ...live, dataset: named(phone ? "by" : "agent", "otto") };
  const lines = () => [...(!done || after.live ? [live] : []), ...(after.beside ? [other] : [])];
  const root = {
    querySelectorAll: (s: string) => (s.startsWith(".msg.live") ? lines() : done ? [saved] : []),
    ownerDocument: { defaultView: { matchMedia: () => ({ matches: still }), getComputedStyle: () => ({ marginBottom: "22px" }) } },
  } as unknown as HTMLElement;
  return { root, eased, redraw: (): void => void (done = true) };
}

const run = (still: boolean, after: Parameters<typeof chat>[1], phone = false): unknown[] => {
  const c = chat(still, after, phone);
  const settle = holdFold(c.root);
  c.redraw();
  settle();
  return c.eased;
};

test("when the line folds, the height the reply loses is held under it and eased away", () => {
  assert.deepEqual(run(false, {}), [["61px", "22px", 240]]);
});

test("it is eased the same way while another agent goes on writing beside it", () => {
  assert.deepEqual(run(false, { beside: true }), [["61px", "22px", 240]]);
});

test("nothing is eased with movement off, while it is still being written, under another agent's message, or when the reply is not lower", () => {
  assert.deepEqual(run(true, {}), []);
  assert.deepEqual(run(false, { live: true }), []);
  assert.deepEqual(run(false, { agent: "noah" }), []);
  assert.deepEqual(run(false, { height: 120 }), []);
});

test("the phone's chat eases the same way", () => {
  assert.deepEqual(run(false, {}, true), [["61px", "22px", 240]]);
  assert.deepEqual(run(false, { agent: "noah" }, true), []);
});
