import { test } from "node:test";
import assert from "node:assert/strict";
import { face } from "./dom.ts";

test("on a file's page an agent has its own face, the same as everywhere else, and a person keeps a letter", () => {
  const agent = face("agt_01hpip", 20);
  assert.match(agent, /<svg/);
  assert.doesNotMatch(agent, /class="vf-l"/);
  for (const person of ["usr_01hsam", "jordan"]) assert.match(face(person, 20), /class="vf-l"/);
});
