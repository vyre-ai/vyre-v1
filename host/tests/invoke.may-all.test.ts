// ctx.mayAll (lib/audience.ts): a handler asks whether every person in a chat may open something, on each person's own grants and never the caller's or an agent's. Memory holds shared memory in a
// mixed chat to it, so a guest never hears what only a teammate may open. Authorize is the real kernel function over a real access snapshot (the rig of invoke.member-level.test.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { AccessSnapshot, authorize } from "../../kernel/src/authorize/index.ts";
import { createInvoke, createRateLimiter, indexCapabilities } from "../src/invoke.ts";
import type { InvokeDeps } from "../src/invoke.ts";
import type { Ctx } from "../../packages/contracts/src/ctx.ts";
import type { CapabilityDef } from "../../packages/contracts/src/types.ts";

const probe = {
  name: "example.probe",
  v: 1,
  summary: "s",
  input: { type: "object" },
  output: { type: "object" },
  errors: [],
  resource: { type: "space" },
  permission: null,
  level: "view",
  risk: "low",
  effects: "read",
  emits: [],
  idempotency: "natural",
  surfaces: {},
  examples: [],
} as unknown as CapabilityDef;

test("mayAll answers on each person's own grants: yes only when every one of them may open it", async () => {
  const s = new AccessSnapshot();
  s.putResource({ id: "spc_1", type: "space", parent_id: null, label: 0, owner_id: null, holds: 0 });
  s.putResource({ id: "fld_deal", type: "folder", parent_id: "spc_1", label: 0, owner_id: null, holds: 0 });
  s.putResource({ id: "fld_open", type: "folder", parent_id: "spc_1", label: 0, owner_id: null, holds: 0 });
  s.putRole({ id: "member", clearance: 2, perms: [], name: "Member" });
  s.putGrant({
    id: "g_m",
    subject_kind: "role",
    subject_id: "member",
    resource_type: "space",
    resource_id: "spc_1",
    level: "view",
  });
  for (const id of ["usr_dana", "usr_gus"]) s.putPrincipal({ id, kind: "person", status: "active", name: id });
  s.addPrincipalRole({ holder: "usr_dana", role: "member" });
  // Gus is a guest: his one grant is the open folder; the deal folder is closed to him
  s.putGrant({
    id: "g_g",
    subject_kind: "actor",
    subject_id: "usr_gus",
    resource_type: "folder",
    resource_id: "fld_open",
    level: "view",
  });
  let seen: Ctx | null = null;
  const deps: InvokeDeps = {
    caps: indexCapabilities([probe]),
    validateInput: () => [],
    authorize: (req) => authorize(s, req),
    handler: () => async (ctx: Ctx) => {
      seen = ctx;
      return {};
    },
    commit: async (b) => b.events.map((e, i) => ({ ...e, seq: i + 1 })),
    idem: { once: (_p: string, _c: string, _k: string, _i: unknown, run: () => Promise<unknown>) => run() } as never,
    rate: createRateLimiter(),
    log: { debug() {}, info() {}, warn() {}, error() {} },
    now: () => 1_000,
  };
  await createInvoke(deps)("example.probe", {}, { space: "spc_1", principal: { kind: "person", id: "usr_dana" } });
  const ctx = seen as unknown as Ctx;
  assert.equal(typeof ctx.mayAll, "function");
  const view = { perm: null, level: "view" as const };
  assert.equal(ctx.mayAll!(["usr_dana"], view, { type: "folder", id: "fld_deal" }), true, "Dana may open the folder");
  assert.equal(
    ctx.mayAll!(["usr_dana", "usr_gus"], view, { type: "folder", id: "fld_deal" }),
    false,
    "the answer is Gus's own, not Dana's: he may not open it",
  );
  assert.equal(
    ctx.mayAll!(["usr_dana", "usr_gus"], view, { type: "folder", id: "fld_open" }),
    true,
    "both may open the open folder",
  );
  assert.equal(
    ctx.mayAll!(["usr_dana", "usr_zed"], view, { type: "folder", id: "fld_deal" }),
    false,
    "a stranger in the list makes it no",
  );
  assert.equal(ctx.mayAll!([], view, { type: "folder", id: "fld_deal" }), true, "nobody else: nothing to hold back");

  // an agent for a person: what both of them may open, and never what only one may
  s.putPrincipal({ id: "agt_rook", kind: "agent", status: "active", name: "Rook" });
  const grant = (id: string, folder: string): void => s.putGrant({ id, subject_kind: "actor", subject_id: "agt_rook", resource_type: "folder", resource_id: folder, level: "view" });
  const rook = (person: string, folder: string): boolean => ctx.agentMay!("agt_rook", person, view, { type: "folder", id: folder });
  assert.equal(rook("usr_dana", "fld_deal"), false, "Dana may open it, the agent may not");
  grant("g_r1", "fld_deal");
  grant("g_r2", "fld_open");
  assert.equal(rook("usr_dana", "fld_deal"), true, "both may");
  assert.equal(rook("usr_gus", "fld_deal"), false, "the agent may, the person it would work for may not");
  assert.equal(rook("usr_gus", "fld_open"), true);
  assert.equal(ctx.agentMay!("agt_nobody", "usr_dana", view, { type: "folder", id: "fld_deal" }), false, "an agent that does not exist");
});

test("what an agent reads for a person inside a chat is noted for the answer check; a person's own read, or one outside a chat, is not", async () => {
  const { hasReads, takeReads } = await import("../src/seams/answer-reads.ts");
  const recGet = {
    ...probe,
    name: "example.get",
    resource: { type: "folder", id: "/folderId" },
  } as unknown as CapabilityDef;
  const s = new AccessSnapshot();
  s.putResource({ id: "spc_1", type: "space", parent_id: null, label: 0, owner_id: null, holds: 0 });
  s.putResource({ id: "fld_deal", type: "folder", parent_id: "spc_1", label: 0, owner_id: null, holds: 0 });
  s.putRole({ id: "member", clearance: 2, perms: [], name: "Member" });
  s.putGrant({
    id: "g_m",
    subject_kind: "role",
    subject_id: "member",
    resource_type: "space",
    resource_id: "spc_1",
    level: "view",
  });
  s.putPrincipal({ id: "usr_dana", kind: "person", status: "active", name: "Dana" });
  s.putPrincipal({ id: "agt_x", kind: "agent", status: "active", name: "X" });
  for (const id of ["usr_dana", "agt_x"]) s.addPrincipalRole({ holder: id, role: "member" });
  // an agent reaches the whole Space only through its own Space grant, never the Member role's (b5cec962a), so the agent is given one; the test is about the note, not that rule
  s.putGrant({
    id: "g_x",
    subject_kind: "actor",
    subject_id: "agt_x",
    resource_type: "space",
    resource_id: "spc_1",
    level: "view",
  });
  const deps: InvokeDeps = {
    caps: indexCapabilities([recGet]),
    validateInput: () => [],
    authorize: (req) => authorize(s, req),
    handler: () => async () => ({}),
    commit: async (b) => b.events.map((e, i) => ({ ...e, seq: i + 1 })),
    idem: { once: (_p: string, _c: string, _k: string, _i: unknown, run: () => Promise<unknown>) => run() } as never,
    rate: createRateLimiter(),
    log: { debug() {}, info() {}, warn() {}, error() {} },
    now: () => 1_000,
  };
  const invoke = createInvoke(deps);
  await invoke(
    "example.get",
    { folderId: "fld_deal" },
    { space: "spc_1", principal: { kind: "person", id: "usr_dana" }, thread: "thr_c" },
  );
  await invoke(
    "example.get",
    { folderId: "fld_deal" },
    { space: "spc_1", principal: { kind: "agent", id: "agt_x" }, actingFor: "usr_dana" },
  );
  assert.equal(hasReads("thr_c", "agt_x", "usr_dana"), false, "no person's own read, and no read outside a chat");
  await invoke(
    "example.get",
    { folderId: "fld_deal" },
    { space: "spc_1", principal: { kind: "agent", id: "agt_x" }, actingFor: "usr_dana", thread: "thr_c" },
  );
  assert.deepEqual(takeReads("thr_c", "agt_x", "usr_dana"), [{ type: "folder", id: "fld_deal" }]);
  assert.deepEqual(takeReads("thr_c", "agt_x", "usr_dana"), [{ type: "folder", id: "fld_deal" }], "the chat keeps it for later answers");
});
