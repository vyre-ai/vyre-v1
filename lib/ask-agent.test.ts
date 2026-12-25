// Who an @ in a message calls.
import test from "node:test";
import assert from "node:assert/strict";
import { mentionsIn } from "./ask-agent.ts";

const two = [
  { id: "agt_juno", kind: "agent" as const, name: "Juno" },
  { id: "agt_vale", kind: "agent" as const, name: "Juno Vale" },
];
const called = (text: string): string[] => mentionsIn(text, two).map((m) => m.id);

test("a whole name wins over the first word of a longer one", () => {
  assert.deepEqual(called("@Juno long job please"), ["agt_juno"]);
});

test("the longer name is still called by its whole name", () => {
  assert.deepEqual(called("@Juno Vale long job please"), ["agt_vale"]);
});

test("a first name that only one has still calls them", () => {
  assert.deepEqual(mentionsIn("@juno hello", [two[1]!]).map((m) => m.id), ["agt_vale"]);
});
