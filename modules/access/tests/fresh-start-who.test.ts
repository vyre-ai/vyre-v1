// A fresh start moves an agent's folder only when the same people can open it afterwards. Admins and members who read by their role alone, with no grant saved for that role, count like everybody else.
import test from "node:test";
import assert from "node:assert/strict";
import type { Ctx } from "../../../packages/contracts/src/ctx.ts";
import { freshStartAccess } from "../handlers/fresh-start.ts";
import { putPrincipal } from "../handlers/roles.ts";
import { levelFor } from "../handlers/share.ts";
import { MemoryDb } from "../fixtures/db.ts";
import { builtDecisionSnapshot, storeOf } from "../projections.ts";

const NOW = 1_700_000_000_000;

/** An agent's folder in one place, the folder it would go to in another. A closed place is one a member may not open; the folder belongs to the owner of the Space, who opens both, so only the others can tell the difference. */
function rig(from: "open" | "closed", to: "open" | "closed") {
  const ctx = {
    space: "spc_test",
    principal: { kind: "person", id: "usr_ada" },
    trace: { traceId: "0123456789abcdef0123456789abcdef" },
    now: () => NOW,
    db: new MemoryDb(),
    emit: () => undefined,
  };
  const store = storeOf(ctx as unknown as Parameters<typeof storeOf>[0]);
  for (const [id, role] of [["usr_ada", "rol_owner"], ["usr_bea", "rol_member"], ["usr_cy", "rol_admin"], ["usr_dan", "rol_member"]] as const) {
    putPrincipal(store, { id, kind: "person", name: id });
    store.setRoles(id, [role]);
  }
  const put = (id: string, parentId: string | null, label: "public" | "restricted"): void =>
    void store.resources.set(id, { id, type: id === "spc_test" ? "space" : "folder", parentId, label, ownerId: "usr_ada", holds: 0 } as never);
  const label = (x: "open" | "closed") => (x === "open" ? "public" : "restricted");
  put("spc_test", null, "public");
  put("fld_from", "spc_test", label(from));
  put("fld_into", "spc_test", label(to));
  put("fld_home", "fld_from", "public");
  store.bump();
  const who = (): string[] =>
    ["usr_ada", "usr_bea", "usr_cy", "usr_dan"].filter((p) => levelFor(store, p, store.resources.get("fld_home")!, NOW, undefined, builtDecisionSnapshot(store)) !== null);
  const move = () => freshStartAccess(ctx as unknown as Ctx, { agentId: "agt_x", folderId: "fld_home", into: "fld_into" });
  return { store, who, move };
}

for (const [from, to] of [["open", "closed"], ["closed", "open"]] as const)
  test(`from an ${from} place to an ${to} one: the move is refused, and nothing changed`, () => {
    const r = rig(from, to);
    const was = r.who();
    assert.equal(was.includes("usr_dan"), from === "open", `the made-up company says something: ${was.join()}`);
    assert.throws(r.move, /would change who can open/);
    assert.deepEqual(r.who(), was);
    assert.equal(r.store.resources.get("fld_home")!.parentId, "fld_from");
  });

test("between two open places it moves, and the same people open it", () => {
  const r = rig("open", "open");
  const was = r.who();
  r.move();
  assert.deepEqual(r.who(), was);
  assert.equal(r.store.resources.get("fld_home")!.parentId, "fld_into");
});
