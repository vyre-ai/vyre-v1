// A key a person named to an agent in a chat (Req.named): their own access is the ceiling, to view and use it, and never past the agent`s clearance.
import test from "node:test";
import assert from "node:assert/strict";
import { AccessSnapshot, authorize } from "../src/authorize/index.ts";
import { namesKey } from "../src/authorize/lent.ts";

type Level = "view" | "use" | "edit" | "manage";

function world(): AccessSnapshot {
  const s = new AccessSnapshot();
  s.putRole({ id: "rol_member", clearance: 1, perms: [], name: "Member" });
  s.putRole({ id: "rol_high", clearance: 3, perms: [], name: "High" });
  for (const [id, kind, role] of [["usr_ada", "person", "rol_high"], ["agt_cy", "agent", "rol_member"], ["agt_helper", "agent", "rol_member"]] as const) {
    s.putPrincipal({ id, kind, status: "active", name: id });
    s.addPrincipalRole({ holder: id, role });
  }
  const put = (id: string, type: string, parent_id: string | null, label = 0): void => s.putResource({ id, type, parent_id, label, owner_id: null, holds: 0 });
  put("spc", "space", null);
  put("vit_law", "vault_item", "spc");
  put("vit_high", "vault_item", "spc", 2);
  s.putGrant({ id: "g_ada", subject_kind: "actor", subject_id: "usr_ada", resource_type: "vault_item", resource_id: "vit_law", level: "manage" });
  s.putGrant({ id: "g_ada_high", subject_kind: "actor", subject_id: "usr_ada", resource_type: "vault_item", resource_id: "vit_high", level: "manage" });
  return s;
}

const req = (id: string, level: Level, principal = "agt_cy") => ({ principal, actingFor: "usr_ada", named: ["vit_law", "vit_high"], action: { perm: null, level }, resource: { type: "vault_item", id }, now: 1 });
const ask = (s: AccessSnapshot, id: string, level: Level, principal?: string) => authorize(s, req(id, level, principal));

test("a named key is used, and never as more than use, whatever the person holds", () => {
  const s = world();
  const used = ask(s, "vit_law", "use");
  assert.equal(used.effect, "allow");
  assert.equal(used.scope!.level, "use");
  assert.equal(ask(s, "vit_law", "edit").effect, "deny");
  assert.equal(ask(s, "vit_law", "manage").effect, "deny");
});

test("naming a key answers for view and use alone, so not for changing or deleting it", () => {
  const s = world();
  const me = { p: { id: "agt_cy", kind: "agent", status: "active" }, clearance: 1 } as unknown as Parameters<typeof namesKey>[1];
  const names = (level: Level) => namesKey(s, me, req("vit_law", level), { id: "vit_law", type: "vault_item" } as Parameters<typeof namesKey>[3]);
  assert.deepEqual((["view", "use", "edit", "manage"] as const).map(names), [true, true, false, false]);
});

test("a helper an agent started gets nothing from a named key, even where its maker may use it", () => {
  const s = world();
  s.makerOf = (id) => (id === "agt_helper" ? "agt_cy" : undefined);
  s.putGrant({ id: "g_cy", subject_kind: "actor", subject_id: "agt_cy", resource_type: "vault_item", resource_id: "vit_law", level: "use" });
  assert.equal(ask(s, "vit_law", "use").effect, "allow");
  assert.equal(ask(s, "vit_law", "use", "agt_helper").effect, "deny");
});

test("a key above the agent`s clearance is not given by naming it", () => {
  assert.equal(ask(world(), "vit_high", "use").effect, "deny");
});
