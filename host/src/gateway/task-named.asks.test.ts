// Who a request for a yes lets in, and how far: reading it is not deciding it.
import test from "node:test";
import assert from "node:assert/strict";
import type { ResourceRow } from "../../../kernel/src/authorize/index.ts";
import { namedChanges, type Asking } from "./task-named.ts";

const row = (id: string, type: ResourceRow["type"], parent_id: string | null, owner_id: string): ResourceRow => ({ id, type, parent_id, owner_id, label: 0, holds: 0 }) as ResourceRow;
const known = [row("spc_x", "space", null, "usr_olivia"), row("agt_ben", "agent", "spc_x", "usr_ben"), row("tsk_ask", "task", null, "usr_olivia")];
const levels = (asking: Asking | null, slot: { kind: string; id: string }, grants: object[] = []): Record<string, string> => {
  const world = { namedOn: () => [slot], askingOf: () => asking, grantsOn: () => grants as never, resource: (id: string) => known.find((r) => r.id === id) };
  let n = 0;
  return Object.fromEntries(namedChanges(world, { id: "tsk_ask", parent_id: null }, () => true, "svc_host", () => `gnt_${++n}`).map((e) => [e.type === "grant.revoked" ? e.id : String(e.payload["subject_id"]), String(e.payload["level"] ?? "gone")]));
};

test("the agent that asks and its person read the request, and only an owner or admin may decide in somebody's place", () => {
  const all = { rol_owner: "manage", rol_admin: "manage", usr_adam: "edit", agt_ben: "use", usr_ben: "use" };
  assert.deepEqual(levels({ from: ["agt_ben"], person: "usr_ben" }, { kind: "person", id: "usr_adam" }), all);
  assert.deepEqual(levels({ from: ["agt_ben"], person: null }, { kind: "person", id: "usr_adam" }), all, "an agent that names nobody asks for the person it belongs to");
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
