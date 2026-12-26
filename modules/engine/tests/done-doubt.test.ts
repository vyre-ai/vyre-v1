// When a claim is doubted: the person just asked for that thing by name, or making it just failed. The words of an answer alone are never enough.
import test from "node:test";
import assert from "node:assert/strict";
import type { TurnDid } from "../../../agent/src/tools/turn-start.ts";
import { claimsIn } from "../done-claims.ts";
import { askedFor, doubted } from "../done-doubt.ts";

const names = (reply: string, asked: string, did: TurnDid[] = []): string[] => doubted(claimsIn(reply), asked, did).map((c) => c.name);
const PIER = "I created the project **Pier**.";
const ASK = "Please create a project called Pier.";
const did = (cap: string, how: TurnDid["how"], name?: string): TurnDid => ({ cap, how, ...(name === undefined ? {} : { name }) });

test("asked for by name and nothing was made: doubted", () => {
  assert.deepEqual(names(PIER, ASK), ["Pier"]);
  assert.deepEqual(names("I created the agent **Zed**.", "Can you hire an agent named Zed?"), ["Zed"]);
  assert.deepEqual(names("I created the project **Café Nord**.", "make the project cafe nord"), ["Café Nord"]);
  assert.deepEqual(names("I added **Scout** to the project **Garden**.", "Add Scout to Garden."), ["Scout"]);
});

test("a call to make it failed: doubted, whatever the person wrote", () => {
  assert.deepEqual(names(PIER, "Please do it", [did("projects.create", "failed", "Pier")]), ["Pier"]);
  assert.deepEqual(names("I added **Scout** to the project **Garden**.", "ok", [did("projects.members.set", "failed")]), ["Scout"]);
  assert.deepEqual(names(PIER, "Please do it", [did("projects.create", "failed", "Quay")]), [], "another one failed");
});

test("no reason in this turn: silent, however the answer is worded", () => {
  for (const asked of ["", "What did you do this week?", "Did you create the project Pier?", "Who made the project Pier?", "Do not create the project Pier yet.", "Tell me about Pier.", "Create the project Pier in Jira.", "Make a draft for Ana: we started the project Pier."])
    assert.deepEqual(names(PIER, asked), [], asked);
});

test("what the agent did explains a name that is not there: renamed, removed, or waiting for a yes", () => {
  assert.deepEqual(names(PIER, ASK, [did("projects.create", "ok", "Pier"), did("projects.archive", "ok")]), []);
  assert.deepEqual(names(PIER, ASK, [did("projects.create", "held", "Pier")]), []);
  assert.deepEqual(names(PIER, ASK, [did("projects.create", "ok", "Harbor")]), [], "made under another name");
  assert.deepEqual(names("I created the agent **Zed**.", "Create the agent Zed", [did("agents.create", "ok", "Zed"), did("agents.update", "ok", "Scout")]), []);
});

test("a try that failed and then worked is looked up, and one of two that was left out is doubted", () => {
  assert.deepEqual(names(PIER, ASK, [did("projects.create", "failed", "Pier"), did("projects.create", "ok", "Pier")]), ["Pier"]);
  assert.deepEqual(names("I created the project **Pier**. I created the project **Quay**.", "Create the projects Pier and Quay", [did("projects.create", "ok", "Pier")]).includes("Quay"), true);
});

test("a request is a verb before the name, in the same sentence", () => {
  assert.equal(askedFor("Create the project Pier", "Pier"), true);
  assert.equal(askedFor("Pier is late. Create a list.", "Pier"), false);
  assert.equal(askedFor("Create the project Pierrot", "Pier"), false);
  assert.equal(askedFor("anything", "🌱"), false);
});

const withIds = (d: TurnDid, ...ids: string[]): TurnDid => ({ ...d, ids });
test("a change to something else explains nothing: the failed try is still doubted", () => {
  const failed = did("projects.create", "failed", "Pier");
  assert.deepEqual(names(PIER, "Please do it", [failed, withIds(did("projects.set", "ok"), "prj_garden")]), ["Pier"]);
  assert.deepEqual(names(PIER, ASK, [withIds(did("records.update", "ok"), "rec_other")]), ["Pier"], "asked for, and only something else was changed");
  assert.deepEqual(names("I created the agent **Zed**.", "ok", [did("agents.create", "failed", "Zed"), withIds(did("agents.update", "ok", "Scout"), "agt_scout")]), ["Zed"]);
  assert.deepEqual(names("I added **Scout** to the project **Garden**.", "ok", [did("projects.members.set", "failed"), withIds(did("projects.members.remove", "ok"), "prj_garden", "agt_quill")]), ["Scout"]);
});

test("made in this answer and then renamed or taken off again, known by its id: silent, also after a failed try", () => {
  const made = withIds(did("projects.create", "ok", "Pier"), "prj_pier", "rec_pier");
  assert.deepEqual(names(PIER, ASK, [did("projects.create", "failed", "Pier"), made, withIds(did("projects.set", "ok", "Harbor"), "prj_pier")]), []);
  assert.deepEqual(names(PIER, ASK, [made, withIds(did("projects.set", "ok"), "prj_garden")]), ["Pier"], "another project was changed: looked up as always");
  const put = withIds(did("projects.members.set", "ok"), "prj_garden", "agt_scout");
  const reply = "I added **Scout** to the project **Garden**.";
  assert.deepEqual(names(reply, "Add Scout to Garden.", [did("projects.members.set", "failed"), put, withIds(did("projects.members.remove", "ok"), "prj_garden", "agt_scout")]), []);
  assert.deepEqual(names(reply, "Add Scout to Garden.", [did("projects.members.set", "failed"), put, withIds(did("projects.members.remove", "ok"), "prj_garden", "agt_quill")]), ["Scout"]);
});

test("something made for a thing, about it or in it is no request to make the thing", () => {
  for (const asked of ["Make slides for the project Pier", "Create a budget for Pier", "Add a page about the project Pier.", "Open a task in Pier", "Make the Pier slides", "Start a chat with the agent Pier"]) assert.equal(askedFor(asked, "Pier"), false, asked);
  for (const asked of ["Set up a project for the boat team called Pier", "Create Pier and Quay", "create the project Pier with two boats", "Make Pier, please", "Create the projects Quay and Pier", "Add Pier to Garden"]) assert.equal(askedFor(asked, "Pier"), true, asked);
});
