// A person's own Assistant is their hands on a project they own and, for the Space's owner, on the Space (owner ruling 4 Nov 2026). Another Space agent asked by the same person is not, and what only a person
// does (handing out access, moving or ending the Space's ownership, removing people) is never done through it.
import test from "node:test";
import assert from "node:assert/strict";
import { authorize } from "../src/authorize/index.ts";
import { buildWorld, NOW, AGENT } from "../src/authorize/fixture.ts";

test("the Assistant of a project's owner manages it; a Space agent acting for the same person does not", () => {
  let worlds = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const { snap } = buildWorld(seed);
    if (snap.info("p1")?.p.status !== "active" || snap.info(AGENT)?.p.status !== "active") continue;
    worlds++;
    snap.putResource({ id: "prj_p1", type: "project", parent_id: "root", label: 0, owner_id: "p1", holds: 0 });
    const asAgent = (cap?: string, acting = "p1") =>
      authorize(snap, {
        principal: AGENT,
        actingFor: acting,
        action: { perm: null, level: "manage" },
        resource: { type: "project", id: "prj_p1" },
        ...(cap ? { cap } : {}),
        now: NOW,
      }).effect;
    const before = asAgent();
    snap.setAssistant(AGENT, true);
    assert.equal(asAgent(), "allow", `seed ${seed}: the Assistant manages its person's project`);
    assert.equal(asAgent("projects.teammates.create"), "allow");
    assert.equal(asAgent(undefined, "p2"), "deny", `seed ${seed}: not for someone else's project`);
    for (const cap of [
      "access.share",
      "access.transfer_ownership",
      "spaces.delete",
      "members.remove",
      "agents.set_owner",
    ])
      assert.equal(asAgent(cap), "deny", `seed ${seed}: ${cap} stays with a person`);
    snap.setAssistant(AGENT, false);
    assert.equal(asAgent(), before, `seed ${seed}: an agent that is not the Assistant is back where it was`);
  }
  assert.ok(worlds >= 20, `worlds exercised: ${worlds}`);
});

test("in a project its person leads and somebody else made, the own Assistant holds one call: who is in it", () => {
  let worlds = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const { snap } = buildWorld(seed);
    if (["p1", "p2", AGENT].some((x) => snap.info(x)?.p.status !== "active")) continue;
    const project = { type: "project", id: "prj_p2" };
    snap.putResource({ id: project.id, type: "project", parent_id: null, label: 0, owner_id: "p2", holds: 0 });
    const own = (owner: string): void => snap.putResource({ id: AGENT, type: "agent", parent_id: "root", label: 0, owner_id: owner, holds: 0 });
    const asks = (cap: string | undefined = "projects.members.set", acting = "p1") =>
      authorize(snap, { principal: AGENT, actingFor: acting, action: { perm: null, level: "manage" }, resource: project, ...(cap ? { cap } : {}), now: NOW }).effect;
    const lead = (id: string, level: "view" | "edit" | "manage", subject = "p1"): void =>
      snap.putGrant({ id, subject_kind: "actor", subject_id: subject, resource_type: "project", resource_id: project.id, level, source: `project:${project.id}` });
    own("p1");
    snap.setAssistant(AGENT, true);
    if (asks() !== "deny") continue; // this world lets the agent in some other way
    worlds++;
    lead("g_low", "edit");
    assert.equal(asks(), "deny", `seed ${seed}: a member Assistant asks for nothing`);
    lead("g_lead", "manage");
    assert.equal(asks(), "allow", `seed ${seed}: the Assistant of a lead may ask`);
    for (const cap of ["projects.members.remove", "projects.delete", "projects.update", "projects.teammates.create", "access.share"])
      assert.equal(asks(cap), "deny", `seed ${seed}: ${cap} is not opened`);
    assert.equal(authorize(snap, { principal: AGENT, actingFor: "p1", action: { perm: null, level: "manage" }, resource: project, now: NOW }).effect, "deny", "a check that names no call gets nothing");
    own("p2");
    assert.equal(asks(), "deny", `seed ${seed}: the Assistant of somebody else is not this lead`);
    own("p1");
    snap.setAssistant(AGENT, false);
    assert.equal(asks(), "deny", `seed ${seed}: another agent of the lead is not either`);
    snap.setAssistant(AGENT, true);
    snap.revokeGrant("g_lead");
    assert.equal(asks(), "deny", `seed ${seed}: no longer the lead, nothing`);
    // somebody who manages it from above, and is not its lead, does it by hand
    snap.putResource({ id: "top", type: "space", parent_id: null, label: 0, owner_id: "p2", holds: 0 });
    snap.putResource({ id: project.id, type: "project", parent_id: "top", label: 0, owner_id: "p2", holds: 0 });
    snap.putGrant({ id: "g_top", subject_kind: "actor", subject_id: "p1", resource_type: "space", resource_id: "top", level: "manage" });
    assert.equal(authorize(snap, { principal: "p1", action: { perm: null, level: "manage" }, resource: project, cap: "projects.members.set", now: NOW }).effect, "allow", "by hand");
    assert.equal(asks(), "deny", `seed ${seed}: managing the Space is not leading the project`);
  }
  assert.ok(worlds >= 10, `worlds exercised: ${worlds}`);
});
