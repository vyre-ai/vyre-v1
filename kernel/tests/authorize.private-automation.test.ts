// A Personal automation sits outside the Space: its person's agent works on it for them up to Edit, and nobody else's agent, or person, reaches it.
import test from "node:test";
import assert from "node:assert/strict";
import { authorize } from "../src/authorize/index.ts";
import { buildWorld, NOW, AGENT } from "../src/authorize/fixture.ts";

test("an agent acting for the owner reaches their Personal automation and its runs up to Edit; acting for anyone else it does not", () => {
  let worlds = 0,
    reached = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const { snap } = buildWorld(seed);
    if (snap.info("p1")?.p.status !== "active" || snap.info("p2")?.p.status !== "active" || snap.info(AGENT)?.p.status !== "active")
      continue;
    worlds++;
    snap.putResource({ id: "aut_p1", type: "automation", parent_id: null, label: 0, owner_id: "p1", holds: 0 });
    snap.putResource({ id: "run_p1", type: "run", parent_id: "aut_p1", label: 0, owner_id: "p1", holds: 0 });
    const as = (actingFor: string, id: string, level: "view" | "edit" | "manage") =>
      authorize(snap, { principal: AGENT, actingFor, action: { perm: null, level }, resource: { type: id.startsWith("run") ? "run" : "automation", id }, now: NOW }).effect;
    for (const id of ["aut_p1", "run_p1"]) {
      assert.equal(as("p2", id, "view"), "deny", `seed ${seed}: another person's agent on ${id}`);
      assert.equal(authorize(snap, { principal: "p2", action: { perm: null, level: "view" }, resource: { type: id.startsWith("run") ? "run" : "automation", id }, now: NOW }).effect, "deny");
      assert.equal(as("p1", id, "manage"), "deny", `seed ${seed}: managing stays with the person`);
    }
    if (as("p1", "aut_p1", "edit") === "allow" && as("p1", "run_p1", "view") === "allow") reached++;
  }
  assert.ok(worlds >= 20, `worlds exercised: ${worlds}`);
  assert.equal(reached, worlds, "the owner's agent reaches it in every world");
});
