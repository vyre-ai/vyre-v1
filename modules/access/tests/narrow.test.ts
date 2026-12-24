// Narrowing through the access module (H1, pass 6): the share capability keeps a narrowing, only someone who manages the thing may set it, and the reads that say who has access agree with the check.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { putPrincipal } from "../handlers/roles.ts";
import { levelFor, share, sharesOf } from "../handlers/share.ts";
import type { ShareCtx } from "../handlers/share.ts";
import { MemoryDb } from "../fixtures/db.ts";
import { EVERYONE, storeOf } from "../projections.ts";

const NOW = 1_700_000_000_000;
class SqlDb extends MemoryDb {}

function rig() {
  const db = new SqlDb();
  const ctx: ShareCtx = {
    space: "spc_test",
    principal: { kind: "person", id: "usr_admin" },
    trace: { traceId: "0123456789abcdef0123456789abcdef" },
    now: () => NOW,
    db,
    emit() {},
  };
  const store = storeOf(ctx);
  const everyone = store.groups.get(EVERYONE)!;
  for (const id of ["usr_admin", "usr_lead", "usr_ana", "usr_bob"]) {
    putPrincipal(store, { id, kind: "person", name: id });
    store.setRoles(id, [id === "usr_admin" ? "rol_owner" : "rol_member"]);
    everyone.members.push({ kind: "person", id });
  }
  const put = (id: string, parentId: string | null, owner: string | null) =>
    store.resources.set(id, { id, type: "site", parentId, label: "public", ownerId: owner, holds: 0, row: { title: id } });
  put("sit_prj", null, "usr_lead");
  put("sit_thr", "sit_prj", "usr_lead");
  store.bump();
  const as = (id: string): ShareCtx => ({ ...ctx, principal: { kind: "person", id } });
  return { store, as };
}
const code = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
  } catch (e) {
    return (e as { error?: { code?: string } }).error?.code ?? "no code";
  }
  return "no error";
};
const level = (r: ReturnType<typeof rig>, who: string, id: string) => levelFor(r.store, who, r.store.resources.get(id)!, NOW, undefined);

test("handlers exist", () => assert.equal(typeof handlers["access.share"], "function"));

test("the share capability keeps a narrowing, and what it narrows is the project's reach, never more", async () => {
  const r = rig();
  for (const who of ["usr_ana", "usr_bob"]) await share(r.as("usr_lead"), { resource: { type: "site", id: "sit_prj" }, subject: { kind: "person", id: who }, level: "edit" } as never);
  assert.equal(level(r, "usr_bob", "sit_thr"), "edit", "before any narrowing the project's reach flows down");
  await share(r.as("usr_lead"), {
    resource: { type: "site", id: "sit_thr" },
    subject: { kind: "person", id: "usr_lead" },
    level: "view",
    conditions: { narrower: { only: ["usr_ana"] } },
  } as never);
  assert.equal(level(r, "usr_ana", "sit_thr"), "edit");
  assert.equal(level(r, "usr_bob", "sit_thr"), null, "bob is kept out of the thread");
  assert.equal(level(r, "usr_lead", "sit_thr"), "manage", "the owner stays in");
  const listed = (await sharesOf(r.as("usr_lead"), { resource: { type: "site", id: "sit_thr" } } as never)) as { shares?: Array<{ grant: { subject: { id: string } } }> };
  const who = (listed.shares ?? []).map((s) => s.grant.subject.id);
  assert.ok(!who.includes("usr_bob"), "who has access does not show bob");
});

test("only someone who manages the thing may narrow it, and a root has nothing to narrow", async () => {
  const r = rig();
  await share(r.as("usr_lead"), { resource: { type: "site", id: "sit_prj" }, subject: { kind: "person", id: "usr_bob" }, level: "edit" } as never);
  const narrow = (as: string, id: string, only: string[]) =>
    code(share(r.as(as), { resource: { type: "site", id }, subject: { kind: "person", id: "usr_lead" }, level: "view", conditions: { narrower: { only } } } as never));
  assert.equal(await narrow("usr_bob", "sit_thr", ["usr_bob"]), "permission.not_contained", "an editor of the project is not the thing's manager");
  assert.equal(await narrow("usr_lead", "sit_prj", ["usr_ana"]), "validation.bad_input", "a project with nothing above it");
  assert.equal(await narrow("usr_lead", "sit_thr", ["not a person"]), "validation.bad_input");
  assert.equal(await narrow("usr_lead", "sit_thr", ["usr_ana"]), "no error");
});
