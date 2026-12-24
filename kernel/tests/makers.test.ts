// A helper is held to its makers in the access check itself (folders, records, apps): single questions and list filters.
import test from "node:test";
import assert from "node:assert/strict";
import { authorize, scopeFor } from "../src/authorize/index.ts";
import type { Req } from "../src/authorize/index.ts";
import { AccessSnapshot } from "../src/authorize/snapshot.ts";

const NOW = 1_000_000;

/** A person, their folder, and two agents acting for them: only `agt_maker`'s grant differs from case to case. */
function world(makerGrant: boolean, makers: Record<string, string> = { agt_helper: "agt_maker" }): AccessSnapshot {
  const snap = new AccessSnapshot();
  snap.makerOf = (id) => makers[id];
  snap.putRole({ id: "rol_member", clearance: 1, perms: [] });
  for (const id of ["usr_a", "agt_maker", "agt_helper"])
    snap.putPrincipal({ id, kind: id.startsWith("usr_") ? "person" : "agent", status: "active" });
  snap.putResource({ id: "spc_1", type: "space", parent_id: null, label: 0, owner_id: "usr_a", holds: 0 });
  snap.putResource({ id: "fld_1", type: "folder", parent_id: "spc_1", label: 0, owner_id: "usr_a", holds: 0 });
  const grant = (id: string, who: string): void =>
    snap.putGrant({ id, subject_kind: "actor", subject_id: who, resource_type: "folder", resource_id: "fld_1", level: "edit" });
  grant("gnt_h", "agt_helper");
  if (makerGrant) grant("gnt_m", "agt_maker");
  return snap;
}

const ask: Req = { principal: "agt_helper", actingFor: "usr_a", action: { perm: null, level: "view" }, resource: { type: "folder", id: "fld_1" }, now: NOW };

test("a helper reaches a folder only when its maker does too", () => {
  assert.equal(authorize(world(true), ask).effect, "allow");
  assert.equal(authorize(world(false), ask).effect, "deny", "its own grant is not enough");
  assert.equal(authorize(world(false, {}), ask).effect, "allow", "an agent a person made keeps its own");
});

test("a list is filtered by the maker too", () => {
  const q = { principal: "agt_helper", actingFor: "usr_a", entityType: "folder", level: "view" as const, now: NOW };
  assert.equal(scopeFor(world(false, { agt_helper: "agt_gone" }), q).emptyBecause, "no_grant", "a maker that cannot be found lets nothing through");
  assert.notDeepEqual(scopeFor(world(false), q).predicate, scopeFor(world(false, {}), q).predicate);
});

test("a line of makers that never ends is a no", () => {
  assert.equal(authorize(world(true, { agt_helper: "agt_maker", agt_maker: "agt_helper" }), ask).effect, "deny");
});
