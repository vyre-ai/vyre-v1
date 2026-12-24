// K2. Every call has a caller, and an agent never has more reach than the person it acts for.
// Stated against the kernel's authorize (kernel/src/authorize/index.ts, the actingFor rule).
import { test } from "node:test";
import assert from "node:assert/strict";
import { authorize } from "../src/authorize/index.ts";
import { AGENT, grant, MEMBER, OTHER_MEMBER, people } from "../../testkit/src/sim/door.ts";

const NOW = 1_000;

export function world() {
  const s = people();
  s.putResource({ id: "fld_sam", type: "folder", parent_id: "spc_sim", label: 0, owner_id: MEMBER, holds: 0 });
  s.putResource({ id: "fld_dana", type: "folder", parent_id: "spc_sim", label: 0, owner_id: OTHER_MEMBER, holds: 0 });
  grant(s, "g_sam", MEMBER, "folder", "fld_sam", "edit");
  grant(s, "g_dana", OTHER_MEMBER, "folder", "fld_dana", "edit");
  grant(s, "g_agent_sam", AGENT, "folder", "fld_sam", "edit");
  grant(s, "g_agent_dana", AGENT, "folder", "fld_dana", "edit");
  return s;
}
const on = (s: ReturnType<typeof people>, principal: string, actingFor: string | undefined, id: string) =>
  authorize(s, { principal, ...(actingFor ? { actingFor } : {}), action: { perm: null, level: "view" }, resource: { type: "folder", id }, now: NOW });

test("K2: an agent asked by Sam reads what Sam can read", () => {
  assert.equal(on(world(), AGENT, MEMBER, "fld_sam").effect, "allow");
});

test("K2: an agent asked by Sam cannot read what Sam cannot, even where the agent itself holds a grant", () => {
  const s = world();
  assert.equal(on(s, AGENT, MEMBER, "fld_dana").effect, "deny", "the agent holds fld_dana, Sam does not");
  assert.equal(on(s, AGENT, OTHER_MEMBER, "fld_dana").effect, "allow", "the same agent asked by Dana reaches it: the person decides");
});

test("K2: a person's reach does not pass through an agent that holds nothing", () => {
  const s = world();
  s.putResource({ id: "fld_only_sam", type: "folder", parent_id: "spc_sim", label: 0, owner_id: MEMBER, holds: 0 });
  grant(s, "g_only_sam", MEMBER, "folder", "fld_only_sam", "edit");
  assert.equal(on(s, AGENT, MEMBER, "fld_only_sam").effect, "deny");
});

test("K2: an agent call with nobody to act for is refused, and the reason says so", () => {
  const r = on(world(), AGENT, undefined, "fld_sam");
  assert.equal(r.effect, "deny");
  assert.equal(r.reason, "agent_needs_actor");
});

test("K2: a call from nobody the Space knows is refused", () => {
  assert.equal(on(world(), "usr_stranger", undefined, "fld_sam").effect, "deny");
});
