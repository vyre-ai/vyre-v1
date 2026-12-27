// Whom a project belongs to after the person who had it is taken out (modules/access/taken-out.ts, projectTakenOut), and who may ask for that.
import test from "node:test";
import assert from "node:assert/strict";
import type { Ctx } from "../../../packages/contracts/src/ctx.ts";
import { MODULE_PATH_CALL, guardCall } from "../../../host/src/daemon/consumers.ts";
import { harness } from "../fixtures/db.ts";
import { putPrincipal } from "../handlers/roles.ts";
import { storeOf } from "../projections.ts";
import { projectTakenOut } from "../taken-out.ts";

const THINGS = [
  { type: "record", id: "rec_1" },
  { type: "folder", id: "fld_1" },
  { type: "project", id: "prj_1" },
];

/** A project of `owner` with its page and its folder, in a company of usr_boss. usr_gone has left the company. */
function world(owner = "usr_maker") {
  const { ctx } = harness();
  const store = storeOf(ctx);
  for (const id of ["usr_boss", "usr_maker", "usr_remover", "usr_lead"])
    putPrincipal(store, { id, kind: "person", name: id });
  putPrincipal(store, { id: "usr_gone", kind: "person", name: "Gone", status: "suspended" });
  for (const r of [...store.resources.values()]) if (r.type === "space") store.resources.delete(r.id);
  store.resources.set("spc_1", { id: "spc_1", type: "space", parentId: null, label: "internal", ownerId: "usr_boss", holds: 0 });
  for (const { type, id } of [...THINGS, { type: "project", id: "prj_other" }])
    store.resources.set(id, { id, type, parentId: null, label: "internal", ownerId: owner, holds: 0 });
  const grant = (id: string, person: string, on: string, level: "manage" | "view", source?: string) =>
    store.grants.set(id, {
      id,
      subject: { kind: "person", id: person },
      resource: { type: on.startsWith("fld") ? "folder" : "project", id: on },
      level,
      conditions: {},
      by: "usr_boss",
      createdAt: 1,
      ...(source ? { source } : {}),
    });
  const out = (line: string[], person = "usr_maker") =>
    projectTakenOut(ctx as unknown as Ctx, { things: THINGS, person, line });
  return { store, grant, out, owners: () => THINGS.map((t) => store.resources.get(t.id)!.ownerId) };
}

test("the project, its page and its folder go to the first in line who is still in the company", () => {
  const a = world();
  assert.deepEqual(a.out(["usr_remover", "usr_lead"]), { heir: "usr_remover" });
  assert.deepEqual(a.owners(), ["usr_remover", "usr_remover", "usr_remover"]);
  assert.equal(a.store.resources.get("prj_other")!.ownerId, "usr_maker", "another project of theirs is untouched");
  const b = world();
  assert.deepEqual(b.out(["usr_gone", "usr_nobody", "usr_maker", "usr_lead"]), { heir: "usr_lead" });
  assert.deepEqual(b.owners(), ["usr_lead", "usr_lead", "usr_lead"]);
});

test("the right a folder keeps for whoever made it goes with it", () => {
  const w = world();
  w.grant("gnt_kept", "usr_maker", "fld_1", "manage", "folder-owner:fld_1");
  w.grant("gnt_lead", "usr_lead", "fld_1", "manage", "project:prj_1");
  w.out(["usr_remover"]);
  const kept = [...w.store.grants.values()].filter((g) => g.source === "folder-owner:fld_1");
  assert.deepEqual(
    kept.map((g) => [g.subject.id, g.level]),
    [["usr_remover", "manage"]],
  );
});

test("with nobody in line it goes to the owner of the company", () => {
  const w = world();
  assert.deepEqual(w.out(["usr_gone"]), { heir: "usr_boss" });
  assert.deepEqual(w.owners(), ["usr_boss", "usr_boss", "usr_boss"]);
});

test("somebody it does not belong to loses only the Manage given by hand, and the owner stays", () => {
  const w = world("usr_lead");
  w.grant("gnt_manage", "usr_maker", "prj_1", "manage");
  w.grant("gnt_view", "usr_maker", "prj_1", "view");
  w.grant("gnt_written", "usr_maker", "prj_1", "manage", "project");
  w.grant("gnt_else", "usr_remover", "prj_1", "manage");
  w.grant("gnt_other", "usr_maker", "prj_other", "manage");
  w.out(["usr_remover"]);
  assert.deepEqual(w.owners(), ["usr_lead", "usr_lead", "usr_lead"]);
  assert.deepEqual(
    ["gnt_manage", "gnt_view", "gnt_written", "gnt_else", "gnt_other"].filter((id) => w.store.grants.has(id)),
    ["gnt_view", "gnt_written", "gnt_else", "gnt_other"],
  );
  assert.deepEqual(w.out(["usr_remover"]), {}, "asked again, nothing changes");
});

test("only the removal itself may ask", () => {
  const name = "access.project_taken_out";
  const trace = { traceId: "0123456789abcdef0123456789abcdef" } as Ctx["trace"];
  const principal = { kind: "person", id: "usr_boss" };
  assert.deepEqual(MODULE_PATH_CALL[name], ["projects.members.remove", "host.hook.consumer.projects.follow_chat"]);
  for (const callerCap of MODULE_PATH_CALL[name]!)
    guardCall(name, { origin: "user", depth: 1, trace, principal, callerCap });
  for (const seed of [
    { origin: "user", depth: 1, callerCap: "chat.post" },
    { origin: "user", depth: 1, callerCap: "projects.members.set" },
    { origin: "user", depth: 1 },
    { origin: "user", depth: 0, callerCap: "projects.members.remove" },
    { origin: "hook", depth: 0 },
    { origin: "mcp", depth: 0 },
  ] as const)
    assert.throws(
      () => guardCall(name, { ...seed, trace, principal }),
      (e) => (e as { error?: { code?: string } }).error?.code === "permission.no_grant",
      JSON.stringify(seed),
    );
});
