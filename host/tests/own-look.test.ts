// The look at a version before an agent's change is not something the agent read, unless the change hands the thing back (host/src/seams/own-look.ts).
import assert from "node:assert/strict";
import test from "node:test";
import { lookBrings, onlyFromLook, onlyItsName } from "../src/seams/own-look.ts";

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

test("the look before a goal is changed does not count against that change, and only that one", () => {
  const input = { goalId: "gol_1", title: "New" };
  const company = { type: "space", id: "spc_1" };
  const look = (had: string[], cap = "goals.update") => {
    const l = { cap, input };
    lookBrings(l, company, had);
    return l;
  };
  assert.deepEqual(onlyFromLook(look([]), "goals.update", { ...input, expectedUpdatedAt: 5 }), ["space:spc_1"]);
  assert.deepEqual(onlyFromLook(look(["space:spc_1"]), "goals.update", input), [], "the agent had read it before, so its words may come from it");
  assert.deepEqual(onlyFromLook(look([]), "goals.update", { ...input, goalId: "gol_2" }), [], "another goal");
  assert.deepEqual(onlyFromLook(look([]), "goals.create", input), [], "another action");
  assert.deepEqual(onlyFromLook({ ...look([]) }, "goals.update", input), [], "a copy says nothing");
  assert.deepEqual(onlyFromLook(undefined, "goals.update", input), [], "no look was made");
  // a change that can let somebody in shows them what the goal says already
  for (const more of [{ helpers: [] }, { projectId: "prj_1" }, { owner: "usr_1" }, { leadAgentId: "agt_1" }, { recordIds: [] }, { permissions: [] }, { plan: [] }, { somethingNew: 1 }])
    assert.deepEqual(onlyFromLook(look([]), "goals.update", { ...input, ...more }), [], JSON.stringify(more));
  assert.deepEqual(onlyFromLook(look([], "automations.update"), "automations.update", input), [], "only goals");
});
