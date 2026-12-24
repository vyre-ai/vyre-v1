// Who may use a private agent, the work it was given, or a closed chat or run is listed only for whoever may open it. Files and folders stay listed for Console.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import { grantsList, principalsEffective, putPrincipal } from "../handlers/roles.ts";
import { storeOf } from "../projections.ts";
import type { AccessCtx } from "../projections.ts";

const CLOSED = ["agt_diary", "tsk_diary", "thr_quiet", "run_quiet"];
const KINDS: Record<string, string> = { agt: "agent", tsk: "task", thr: "thread", run: "run", fld: "folder" };

/** Olivia owns all of it. Each thing has a grant for Noah, and the private agent holds a grant on a folder. `opens` is what the caller may open. */
function world(principal: { kind: string; id: string }, opens: readonly string[]): AccessCtx {
  const h = harness();
  const store = storeOf(h.ctx);
  putPrincipal(store, { id: "usr_olivia", kind: "person", name: "Olivia" });
  putPrincipal(store, { id: "usr_noah", kind: "person", name: "Noah" });
  putPrincipal(store, { id: "agt_diary", kind: "agent", name: "Diary", owner: "usr_olivia" });
  const give = (id: string, subject: { kind: "person" | "agent"; id: string }, on: string): void => {
    store.grants.set(id, { id, subject, resource: { type: KINDS[on.slice(0, 3)]!, id: on }, level: "view", conditions: {}, by: "usr_olivia", createdAt: 1 });
  };
  for (const id of [...CLOSED, "tsk_open", "fld_shut"]) {
    store.resources.set(id, { id, type: KINDS[id.slice(0, 3)]!, parentId: null, label: "internal", ownerId: "usr_olivia", holds: 0 });
    give(`gnt_${id}`, { kind: "person", id: "usr_noah" }, id);
  }
  give("gnt_held", { kind: "agent", id: "agt_diary" }, "fld_shut");
  store.bump();
  return { ...h.ctx, principal, authorize: (_a: unknown, r: { id: string }) => ({ effect: opens.includes(r.id) ? "allow" : "deny" }) } as unknown as AccessCtx;
}
const admin = { kind: "person", id: "usr_admin" };

test("an admin reads who may use the folders and the open task, and nothing of what is closed to them", async () => {
  const got = await grantsList(world(admin, ["tsk_open"]), {});
  assert.deepEqual(got.grants.map((g) => g.id).sort(), ["gnt_fld_shut", "gnt_tsk_open"]);
  assert.equal(got.total, 2, "the count does not tell either");
});

test("asked for a closed thing by its own id, the list is empty, as for one that does not exist", async () => {
  const ctx = world(admin, []);
  for (const id of CLOSED) assert.deepEqual(await grantsList(ctx, { resource: { type: KINDS[id.slice(0, 3)]!, id } }), { grants: [], total: 0 }, id);
  assert.deepEqual(await grantsList(ctx, { subject: { kind: "agent", id: "agt_diary" } }), { grants: [], total: 0 });
});

test("what a person owns and was given leaves out what the reader may not open", async () => {
  const ctx = world(admin, ["tsk_open"]);
  const olivia = await principalsEffective(ctx, { principal: { kind: "person", id: "usr_olivia" } });
  assert.deepEqual(olivia.owns.map((r) => r.id).sort(), ["fld_shut", "tsk_open"]);
  const noah = await principalsEffective(ctx, { principal: { kind: "person", id: "usr_noah" } });
  assert.deepEqual(noah.grants.map((g) => g.resource.id).sort(), ["fld_shut", "tsk_open"]);
});

test("who may open all of it, and the server itself, read every row", async () => {
  const all = [...CLOSED, "tsk_open", "fld_shut"];
  for (const ctx of [world({ kind: "person", id: "usr_olivia" }, all), world({ kind: "service", id: "host" }, [])]) {
    assert.equal((await grantsList(ctx, {})).total, 7);
    assert.equal((await principalsEffective(ctx, { principal: { kind: "person", id: "usr_olivia" } })).owns.length, 6);
  }
});
