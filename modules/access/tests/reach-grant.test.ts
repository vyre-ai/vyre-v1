// access.reach_grant: how a chat narrowed to some people lets its seated people in (modules/chat/handlers/reach-door.ts). System only; `use` on one thread tagged reach:<thread>; nothing else.
import test from "node:test";
import assert from "node:assert/strict";
import { authorize } from "../../../kernel/src/authorize/index.ts";
import { putPrincipal } from "../handlers/roles.ts";
import { reachGrant } from "../handlers/share.ts";
import type { ShareCtx } from "../handlers/share.ts";
import { MemoryDb } from "../fixtures/db.ts";
import { EVERYONE, storeOf } from "../projections.ts";

const NOW = 1_700_000_000_000;
function rig() {
  const ctx: ShareCtx = {
    space: "spc_test",
    principal: { kind: "person", id: "usr_ada" },
    trace: { traceId: "0123456789abcdef0123456789abcdef" },
    now: () => NOW,
    db: new MemoryDb(),
    emit() {},
  };
  const store = storeOf(ctx as unknown as Parameters<typeof storeOf>[0]);
  const everyone = store.groups.get(EVERYONE)!;
  for (const id of ["usr_ada", "usr_bea", "usr_cal"]) {
    putPrincipal(store, { id, kind: "person", name: id });
    store.setRoles(id, [id === "usr_ada" ? "rol_owner" : "rol_member"]);
    everyone.members.push({ kind: "person", id });
  }
  putPrincipal(store, { id: "agt_x", kind: "agent", name: "X", owner: "usr_ada" });
  store.resources.set("spc_test", { id: "spc_test", type: "space", parentId: null, label: "public", ownerId: "usr_ada", holds: 0 });
  // a project the Space's members belong to, a chat open to it, and a chat narrowed to some people (under the Space)
  store.resources.set("prj_a", { id: "prj_a", type: "project", parentId: "spc_test", label: "public", ownerId: "usr_ada", holds: 0 });
  store.resources.set("thr_open", { id: "thr_open", type: "thread", parentId: "prj_a", label: "public", ownerId: "usr_ada", holds: 0 });
  store.resources.set("thr_shut", { id: "thr_shut", type: "thread", parentId: "spc_test", label: "public", ownerId: "usr_ada", holds: 0 });
  store.grants.set("gnt_proj", {
    id: "gnt_proj", subject: { kind: "person", id: "usr_bea" }, resource: { type: "project", id: "prj_a" }, level: "use", conditions: {}, by: "usr_ada", createdAt: NOW,
  });
  store.bump();
  const can = (who: string, id: string): boolean =>
    authorize(store.snapshot(), { principal: who, action: { perm: null, level: "use" }, resource: { type: "thread", id }, now: NOW }).effect === "allow";
  return { ctx, store, can, nested: { ...ctx, depth: 1, callerCap: "threads.set_reach", callerModule: "chat" } as ShareCtx };
}
const code = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
    return "none";
  } catch (e) {
    return (e as { error?: { code?: string } }).error?.code ?? "?";
  }
};

test("a project member reaches a chat open to the project, and does not reach one narrowed under the Space until seated; unseated, they lose it at once", async () => {
  const r = rig();
  assert.ok(r.can("usr_bea", "thr_open"), "a project member reaches what is under the project");
  assert.ok(!r.can("usr_bea", "thr_shut"), "a chat under the Space is closed to a project member");
  assert.deepEqual(await reachGrant(r.nested, { threadId: "thr_shut", give: ["usr_bea"] }), { given: 1, taken: 0 });
  assert.ok(r.can("usr_bea", "thr_shut"), "seated: allowed");
  assert.ok(!r.can("usr_cal", "thr_shut"), "someone else is still out");
  assert.deepEqual(await reachGrant(r.nested, { threadId: "thr_shut", revoke: ["usr_bea"] }), { given: 0, taken: 1 });
  assert.ok(!r.can("usr_bea", "thr_shut"), "left: refused in the same call");
});

test("a direct call by a person or an agent is refused and grants nothing; the same person twice gives one grant", async () => {
  const r = rig();
  assert.equal(await code(reachGrant(r.ctx, { threadId: "thr_shut", give: ["usr_cal"] })), "permission.no_grant");
  assert.equal(await code(reachGrant({ ...r.ctx, principal: { kind: "agent", id: "agt_x" } }, { threadId: "thr_shut", give: ["usr_cal"] })), "permission.no_grant");
  assert.ok(!r.can("usr_cal", "thr_shut"));
  await reachGrant(r.nested, { threadId: "thr_shut", give: ["usr_cal"] });
  assert.deepEqual(await reachGrant(r.nested, { threadId: "thr_shut", give: ["usr_cal"] }), { given: 0, taken: 0 });
  assert.equal([...r.store.grants.values()].filter((g) => g.source === "reach:thr_shut").length, 1);
});

test("it gives use on a thread and nothing else: not a record, not a non-person, not a grant of another source", async () => {
  const r = rig();
  assert.equal(await code(reachGrant(r.nested, { threadId: "prj_a", give: ["usr_cal"] })), "validation.not_found", "only a thread");
  assert.equal(await code(reachGrant(r.nested, { threadId: "thr_shut", give: ["agt_x"] })), "validation.not_found", "only a person");
  const g = [...r.store.grants.values()];
  await reachGrant(r.nested, { threadId: "thr_shut", give: ["usr_cal"] });
  const made = [...r.store.grants.values()].filter((x) => !g.includes(x));
  assert.deepEqual(made.map((x) => [x.level, x.resource, x.source, x.subject]), [["use", { type: "thread", id: "thr_shut" }, "reach:thr_shut", { kind: "person", id: "usr_cal" }]]);
  // taking back never touches a grant that came from somewhere else
  r.store.grants.set("gnt_other", { id: "gnt_other", subject: { kind: "person", id: "usr_cal" }, resource: { type: "thread", id: "thr_shut" }, level: "view", conditions: {}, by: "usr_ada", createdAt: NOW });
  await reachGrant(r.nested, { threadId: "thr_shut", revoke: ["usr_cal"] });
  assert.ok(r.store.grants.has("gnt_other"));
});

test("the server's own service can call it for a backfill", async () => {
  const r = rig();
  assert.deepEqual(await reachGrant({ ...r.ctx, principal: { kind: "service", id: "svc_host" } }, { threadId: "thr_shut", give: ["usr_cal"] }), { given: 1, taken: 0 });
});

test("only the host's service, or a call the chat module itself made, may call it: a nested call from another capability is refused and grants nothing", async () => {
  const r = rig();
  const as = (callerCap: string | undefined, extra: object = {}) => ({ ...r.ctx, depth: 1, callerCap, callerModule: "chat", ...extra }) as ShareCtx;
  for (const cap of ["files.write", "records.update", "access.share", undefined])
    assert.equal(await code(reachGrant(as(cap), { threadId: "thr_shut", give: ["usr_cal"] })), "permission.no_grant", String(cap));
  assert.equal(await code(reachGrant(as("threads.set_reach", { forwarded: true }), { threadId: "thr_shut", give: ["usr_cal"] })), "permission.no_grant", "forwarded for someone");
  assert.equal(await code(reachGrant({ ...r.ctx, depth: 0, callerCap: "threads.set_reach" } as ShareCtx, { threadId: "thr_shut", give: ["usr_cal"] })), "permission.no_grant", "not nested");
  // a capability NAMED chat.x or threads.x that another module owns (an app a Space installed): refused, whatever its name says
  assert.equal(await code(reachGrant(as("chat.x", { callerModule: "files" }), { threadId: "thr_shut", give: ["usr_cal"] })), "permission.no_grant", "another module's chat.x");
  assert.equal(await code(reachGrant(as("threads.x", { callerModule: undefined }), { threadId: "thr_shut", give: ["usr_cal"] })), "permission.no_grant", "no module known");
  assert.ok(!r.can("usr_cal", "thr_shut"));
  assert.deepEqual(await reachGrant(as("threads.set_reach"), { threadId: "thr_shut", give: ["usr_cal"] }), { given: 1, taken: 0 });
  assert.deepEqual(await reachGrant(as("chat.person_left"), { threadId: "thr_shut", revoke: ["usr_cal"] }), { given: 0, taken: 1 });
});
