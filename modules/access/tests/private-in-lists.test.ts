// Somebody's private agent stays out of what everybody is given and out of the list of who is here, for the Space's owner and admins too.
import test from "node:test";
import assert from "node:assert/strict";
import { defaultsSet, principalsList, putPrincipal } from "../handlers/roles.ts";
import type { AccessCtx } from "../projections.ts";
import { MemoryDb } from "../fixtures/db.ts";
import { setPrivate, storeOf } from "../projections.ts";

const NOW = 1_700_000_000_000;
const DIARY = "agt_diary", HOME = "fld_diary", TEAM = "agt_team";

function rig() {
  const as = (id: string, actingFor?: string): AccessCtx =>
    ({ space: "spc_test", principal: { kind: id.startsWith("agt_") ? "agent" : "person", id }, ...(actingFor ? { actingFor } : {}), trace: { traceId: "0123456789abcdef0123456789abcdef" }, now: () => NOW, db, emit() {} }) as unknown as AccessCtx;
  const db = new MemoryDb();
  const store = storeOf(as("usr_ada"));
  for (const [id, role] of [["usr_ada", "rol_owner"], ["usr_adam", "rol_admin"], ["usr_ruby", "rol_member"], ["usr_sam", "rol_member"]] as const) {
    putPrincipal(store, { id, kind: "person", name: id });
    store.setRoles(id, [role]);
  }
  putPrincipal(store, { id: DIARY, kind: "agent", name: "Zebradiary", owner: "usr_ruby" } as never);
  putPrincipal(store, { id: TEAM, kind: "agent", name: "Helper", owner: "usr_ruby" } as never);
  const put = (id: string, type: string, parentId: string | null, ownerId: string, row?: Record<string, unknown>) =>
    store.resources.set(id, { id, type, parentId, label: "public", ownerId, holds: 0, ...(row ? { row } : {}) } as never);
  put("spc_test", "space", null, "usr_ada");
  put(DIARY, "agent", "spc_test", "usr_ruby", { audience: "me" });
  put(HOME, "folder", "spc_test", "usr_ruby", { audience: "me" });
  put(TEAM, "agent", "spc_test", "usr_ruby");
  store.grants.set("gnt_diaryhome", { id: "gnt_diaryhome", subject: { kind: "agent", id: DIARY }, resource: { type: "folder", id: HOME }, level: "edit", conditions: {}, by: "usr_ruby", createdAt: NOW } as never);
  // what the Space's roles hold on everything in it, as on a real Space
  for (const [role, level] of [["rol_owner", "manage"], ["rol_admin", "manage"], ["rol_member", "use"]] as const)
    store.grants.set(`gnt_${role}`, { id: `gnt_${role}`, subject: { kind: "role", id: role }, resource: { type: "space", id: "spc_test" }, level, conditions: {}, by: "usr_ada", createdAt: NOW } as never);
  // Ruby gave the team agent to the others by name; an agent nobody was given is hers alone
  for (const [id, level] of [["usr_ada", "use"], ["usr_adam", "manage"], ["usr_sam", "use"]] as const)
    store.grants.set(`gnt_${id}`, { id: `gnt_${id}`, subject: { kind: "person", id }, resource: { type: "agent", id: TEAM }, level, conditions: {}, by: "usr_ruby", createdAt: NOW } as never);
  store.bump();
  return { as, store };
}
const why = (e: unknown): string => JSON.stringify([(e as { error?: { code?: string } }).error?.code ?? (e as { code?: string }).code, (e as Error).message]);
const refusal = async (p: Promise<unknown>): Promise<string> => p.then(() => "allowed", why);

test("an admin can not give everybody a private agent or its folder: it reads as one that was never made, and nothing else is lost", async () => {
  const { as, store } = rig();
  await defaultsSet(as("usr_adam"), { grants: [{ resource: { type: "agent", id: TEAM }, level: "use" }] });
  for (const who of ["usr_ada", "usr_adam"])
    for (const [type, id] of [["agent", DIARY], ["folder", HOME], ["space", DIARY], ["record_type", DIARY]] as const) {
      const none = await refusal(defaultsSet(as(who), { grants: [{ resource: { type: "agent", id: "agt_never" }, level: "manage" }] }));
      assert.match(none, /validation\.not_found/);
      assert.equal(await refusal(defaultsSet(as(who), { grants: [{ resource: { type, id }, level: "manage" }] })), none, `${who} ${type} ${id}`);
    }
  assert.deepEqual([...store.grants.values()].filter((g) => g.subject.id === "grp_everyone").map((g) => g.resource.id), [TEAM], "a refused change takes nothing away");
});

test("what everybody holds already may stay in the list, and a record type may be named before it is made", async () => {
  const { as } = rig();
  const both = [{ resource: { type: "agent", id: TEAM }, level: "use" }, { resource: { type: "record_type", id: "note_board" }, level: "edit" }] as const;
  assert.equal((await defaultsSet(as("usr_adam"), { grants: [...both] })).grants.length, 2);
  assert.equal((await defaultsSet(as("usr_adam"), { grants: [...both] })).grants.length, 2);
});

test("the list of people and agents leaves a private agent out, for everybody but its person", async () => {
  const { as } = rig();
  const names = async (c: AccessCtx) => (await principalsList(c, {})).principals.map((p) => p.id);
  for (const c of [as("usr_ada"), as("usr_adam"), as("usr_sam"), as(TEAM, "usr_sam")]) {
    assert.ok(!(await names(c)).includes(DIARY));
    assert.ok((await names(c)).includes(TEAM), "a team agent is listed");
    assert.deepEqual(await principalsList(c, { q: "Zebra" }), { principals: [], total: 0 });
  }
  assert.ok((await names(as("usr_ruby"))).includes(DIARY));
});

test("an agent closed to you is still named where it talks with you: a guest and a member read it, and nobody else does", async () => {
  const { as, store } = rig();
  putPrincipal(store, { id: "usr_gus", kind: "person", name: "usr_gus" });
  putPrincipal(store, { id: "agt_alone", kind: "agent", name: "Alone", owner: "usr_ruby" } as never);
  store.resources.set("agt_alone", { id: "agt_alone", type: "agent", parentId: "spc_test", label: "public", ownerId: "usr_ruby", holds: 0, row: { audience: "me" } } as never);
  // the channels each of them was added to; the diary is in them, the other private agent in none
  const inChannel = (id: string): AccessCtx =>
    ({
      ...as(id),
      call: async (cap: string) => (cap === "channels.list" ? { channels: [{ members: [{ id }, { id: "usr_ruby" }], agents: [{ agentId: DIARY }] }] } : {}),
    }) as unknown as AccessCtx;
  const guest = { ...inChannel("usr_gus"), authorize: () => ({ effect: "deny" }) } as unknown as AccessCtx;
  for (const c of [guest, inChannel("usr_sam"), inChannel("usr_adam")]) {
    const rows = (await principalsList(c, {})).principals;
    assert.equal(rows.find((p) => p.id === DIARY)?.name, "Zebradiary");
    assert.ok(!rows.some((p) => p.id === "agt_alone"), "an agent in none of their chats stays unnamed");
  }
});

test("a writer a goal shows you is named by its name and nothing more, also a deleted agent; no other id is", async () => {
  const { as, store } = rig();
  putPrincipal(store, { id: "usr_gus", kind: "person", name: "usr_gus" });
  for (const id of ["agt_wrote", "agt_helps", "agt_elsewhere"]) putPrincipal(store, { id, kind: "agent", name: id.slice(4), owner: "usr_ruby", title: "Keeps the books" } as never);
  const shown = { goal: { helpers: [{ id: "agt_helps" }] }, activity: [{ by: "agt_wrote>usr_ruby", text: "ask agt_elsewhere" }] };
  const looking = (c: AccessCtx): AccessCtx =>
    ({
      ...c,
      call: async (cap: string, i: { goalId?: string }) => {
        if (cap !== "goals.get") return { channels: [] };
        if (i.goalId !== "gol_1") throw new Error("not found");
        return shown;
      },
    }) as unknown as AccessCtx;
  const ids = ["agt_wrote", "agt_helps", "agt_elsewhere"];
  const rows = (await principalsList(looking(as("usr_sam")), { ids, goalId: "gol_1" })).principals;
  assert.deepEqual(rows.map((p) => [p.id, p.name, p.owner, p.title]), [["agt_helps", "helps", undefined, undefined], ["agt_wrote", "wrote", undefined, undefined]]);
  for (const input of [{ ids }, { ids, goalId: "gol_closed" }]) assert.deepEqual((await principalsList(looking(as("usr_sam")), input)).principals, [], "no goal they can open, no name");
  const guest = { ...looking(as("usr_gus")), authorize: () => ({ effect: "deny" }) } as unknown as AccessCtx;
  assert.deepEqual((await principalsList(guest, { ids, goalId: "gol_1" })).principals, []);
});

test("somebody's own agent reads as theirs on a goal, also after it was deleted", async () => {
  const { as, store } = rig();
  putPrincipal(store, { id: "agt_outside", kind: "agent", name: "Secretname", owner: "usr_ruby" } as never);
  setPrivate(store, "agt_outside", true);
  const c = { ...as("usr_sam"), call: async (cap: string) => (cap === "goals.get" ? { activity: [{ by: "agt_outside" }] } : { channels: [] }) } as unknown as AccessCtx;
  assert.deepEqual((await principalsList(c, { ids: ["agt_outside"], goalId: "gol_1" })).principals.map((p) => p.name), ["usr_ruby (Agent)"]);
  // deleted for good: the directory no longer has it, and nothing else is asked for its old name
  store.principals.delete("agt_outside");
  assert.deepEqual((await principalsList(c, { ids: ["agt_outside"], goalId: "gol_1" })).principals, []);
});
