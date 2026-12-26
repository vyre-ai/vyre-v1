// Who a request for a yes lets in, and how far: reading it is not deciding it.
import test from "node:test";
import assert from "node:assert/strict";
import type { ResourceRow } from "../../../kernel/src/authorize/index.ts";
import { namedChanges, type Asking } from "./task-named.ts";

const row = (id: string, type: ResourceRow["type"], parent_id: string | null, owner_id: string): ResourceRow => ({ id, type, parent_id, owner_id, label: 0, holds: 0 }) as ResourceRow;
const known = [row("spc_x", "space", null, "usr_olivia"), row("agt_ben", "agent", "spc_x", "usr_ben"), row("tsk_ask", "task", null, "usr_olivia")];
const levels = (asking: Asking | null, slot: { kind: string; id: string }, grants: object[] = [], first: object[] = []): Record<string, string> => {
  const world = { namedOn: () => [...first, { ...slot, slot: "approver" }] as never, askingOf: () => asking, grantsOn: () => grants as never, resource: (id: string) => known.find((r) => r.id === id) };
  let n = 0;
  return Object.fromEntries(namedChanges(world, { id: "tsk_ask", parent_id: null }, () => true, "svc_host", () => `gnt_${++n}`).map((e) => [e.type === "grant.revoked" ? e.id : String(e.payload["subject_id"]), String(e.payload["level"] ?? "gone")]));
};

test("the agent that asks and its person read the request, and no owner or admin does because of their role", () => {
  const all = { usr_adam: "edit", agt_ben: "use", usr_ben: "use" };
  assert.deepEqual(levels({ from: ["agt_ben"], person: "usr_ben" }, { kind: "person", id: "usr_adam" }), all);
  assert.deepEqual(levels({ from: ["agt_ben"], person: null }, { kind: "person", id: "usr_adam" }), all, "an agent that names nobody asks for the person it belongs to");
});

test("a shared agent that asks for somebody else lets in that person and never whoever made it", () => {
  const all = { usr_adam: "edit", usr_noah: "use", agt_ben: "use" };
  assert.deepEqual(levels({ from: ["usr_noah", "agt_ben"], person: null }, { kind: "person", id: "usr_adam" }), all);
  assert.deepEqual(levels({ from: ["agt_ben"], person: "usr_noah" }, { kind: "person", id: "usr_adam" }), all);
  const before = [{ id: "gnt_maker", key: "actor:usr_ben", level: "use", source: "on-task" }];
  assert.equal(levels({ from: ["usr_noah", "agt_ben"], person: null }, { kind: "person", id: "usr_adam" }, before)["gnt_maker"], "gone", "a maker let in before this version is let out");
});

test("a member who asks for themselves reads it and gets no right to say yes", () => {
  assert.equal(levels({ from: ["usr_ben"], person: null }, { kind: "role", id: "admin" })["usr_ben"], "use");
});

test("handed on, the one before is let out", () => {
  const before = [{ id: "gnt_old", key: "actor:usr_fiona", level: "edit", source: "on-task" }];
  assert.equal(levels({ from: ["agt_ben"], person: "usr_ben" }, { kind: "person", id: "usr_adam" }, before)["gnt_old"], "gone");
});

test("another task under nothing lets in nobody but who is on it", () => {
  assert.deepEqual(levels(null, { kind: "person", id: "usr_adam" }), { usr_adam: "use" });
});

test("put to the admins, the admins and the owner decide; put to the owner, the owner alone", () => {
  const asks = { from: ["agt_ben"], person: "usr_ben" };
  const [ben, owner] = [{ agt_ben: "use", usr_ben: "use" }, { rol_owner: "manage", owner: "manage" }];
  const both = { ...owner, rol_admin: "manage", admin: "manage" }; // a Space writes a role as "owner" or as "rol_owner"
  assert.deepEqual(levels(asks, { kind: "role", id: "rol_admin" }), { ...both, ...ben });
  assert.deepEqual(levels(asks, { kind: "role", id: "rol_owner" }), { ...owner, ...ben });
  assert.deepEqual(levels(asks, { kind: "role", id: "admin" }), { ...both, ...ben });
  assert.deepEqual(levels(asks, { kind: "role", id: "rol_sales" }), { rol_sales: "edit", ...ben });
});

test("passed up from the admins to the owner, the admins may still read it and no longer decide", () => {
  const before = [{ id: "gnt_admin", key: "role:rol_admin", level: "manage", source: "on-task" }];
  const now = levels({ from: ["agt_ben"], person: "usr_ben" }, { kind: "role", id: "rol_owner" }, before, [{ kind: "role", id: "rol_admin", slot: "assigned" }]);
  assert.deepEqual([now["gnt_admin"], now["rol_admin"], now["rol_owner"]], ["gone", "edit", "manage"]);
});

test("an owner let in before this version is let out", () => {
  const before = [{ id: "gnt_owner", key: "role:rol_owner", level: "manage", source: "on-task" }];
  assert.equal(levels({ from: ["agt_ben"], person: "usr_ben" }, { kind: "person", id: "usr_adam" }, before)["gnt_owner"], "gone");
});
