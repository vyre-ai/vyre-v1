// The server may take back what an invite gave a guest on a channel (modules/chat/handlers/guest-out.ts), and nothing else by itself: not what a person gave by hand, not another kind of thing an invite opened, and
// not for a service a customer made.
import test from "node:test";
import assert from "node:assert/strict";
import { unshare } from "../handlers/share.ts";
import type { ShareCtx } from "../handlers/share.ts";
import { putPrincipal } from "../handlers/roles.ts";
import { MemoryDb } from "../fixtures/db.ts";
import { storeOf } from "../projections.ts";

const GUEST = { kind: "person", id: "usr_guest" } as const;

function rig() {
  const ctx: ShareCtx = {
    space: "spc_test",
    principal: { kind: "service", id: "svc_host" },
    trace: { traceId: "0123456789abcdef0123456789abcdef" },
    now: () => 1_700_000_000_000,
    db: new MemoryDb(),
    emit() {},
  };
  const store = storeOf(ctx);
  for (const id of ["usr_admin", GUEST.id]) putPrincipal(store, { id, kind: "person", name: id });
  store.setRoles("usr_admin", ["rol_owner"]);
  for (const [id, type] of [["chn_1", "channel"], ["prj_1", "project"]] as const)
    store.resources.set(id, { id, type, parentId: null, label: "public", ownerId: "usr_admin", holds: 0, row: { title: id } });
  const give = (id: string, type: string, on: string, source?: string) =>
    store.grants.set(id, { id, subject: { ...GUEST }, resource: { type, id: on }, level: "view", conditions: {}, by: "usr_admin", createdAt: 1, ...(source ? { source } : {}) } as never);
  give("gnt_invite", "channel", "chn_1", "invite:inv_1");
  give("gnt_added", "channel", "chn_1", "channel:chn_1");
  give("gnt_other", "channel", "chn_1", "channel:chn_2");
  give("gnt_hand", "channel", "chn_1");
  give("gnt_project", "project", "prj_1", "invite:inv_1");
  store.bump();
  return { ctx, store };
}

test("the server takes back an invite's access to a channel", async () => {
  const { ctx, store } = rig();
  assert.deepEqual(await unshare(ctx, { grantId: "gnt_invite" }), { revoked: 1 });
  assert.equal(store.grants.has("gnt_invite"), false);
});

test("and the access somebody got by being added to that channel", async () => {
  const { ctx, store } = rig();
  assert.deepEqual(await unshare(ctx, { grantId: "gnt_added" }), { revoked: 1 });
  assert.equal(store.grants.has("gnt_added"), false);
});

for (const id of ["gnt_hand", "gnt_other", "gnt_project"])
  test(`the server does not take ${id} away by itself`, async () => {
    const { ctx, store } = rig();
    await assert.rejects(async () => unshare(ctx, { grantId: id }), /Manage/);
    assert.equal(store.grants.has(id), true);
  });

test("a service a customer made can not do it", async () => {
  const { ctx, store } = rig();
  await assert.rejects(async () => unshare({ ...ctx, principal: { kind: "service", id: "svc_form_1" } }, { grantId: "gnt_invite" }));
  assert.equal(store.grants.has("gnt_invite"), true);
});
