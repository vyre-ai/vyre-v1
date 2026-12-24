// The look at a version before an agent's change is not something the agent read, unless the change hands the thing back (host/src/seams/own-look.ts).
import assert from "node:assert/strict";
import test from "node:test";
import { onlyItsName } from "../src/seams/own-look.ts";

const definition = { triggers: [], nodes: [] };
const saved = (more: object = {}): object => ({ automation: { id: "aut_1", name: "Turns", definition: { nodes: ["310k"] }, ...more } });
const updates = (input: object, now: unknown = saved()): boolean => onlyItsName({ cap: "automations.update", input }, now);

test("a file that is written over answers with its name only", () => {
  for (const cap of ["files.write", "files.save"]) assert.equal(onlyItsName({ cap, input: { fileId: "fil_1" } }, { versions: [] }), true, cap);
});

test("an automation counts as read as soon as anything of it comes back that the agent did not write", () => {
  assert.equal(updates({ definition }), true);
  assert.equal(updates({ name: "New" }), false, "its steps come back");
  assert.equal(updates({ definition: null }), false);
  assert.equal(updates({ definition }, saved({ description: "Cedar pays 310k" })), false, "its description comes back");
  assert.equal(updates({ definition, description: "mine" }, saved({ description: "Cedar pays 310k" })), true);
  assert.equal(updates({ definition }, {}), false, "nobody knows what it holds");
});

test("a change that answers with the whole thing counts as reading it", () => {
  for (const cap of ["records.update", "tasks.update", "notes.update", "memory.page.put", "sites.update", "goals.update", "calendar.update_event", "vault.item.update"])
    assert.equal(onlyItsName({ cap, input: { definition } }, saved()), false, cap);
});
