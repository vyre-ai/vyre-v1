// An item the server makes about somebody's own routine carries its name and words, so it is that person's alone.
import test from "node:test";
import assert from "node:assert/strict";
import type { ResourceRow } from "../../../kernel/src/authorize/index.ts";
import { createResourceRegistrar } from "./resources.ts";
import type { TaskPlaces } from "./task-home.ts";
import { namedChanges } from "./task-named.ts";
import { opensPrivate } from "./task-opens.ts";

const HOST = { kind: "service", id: "svc_host" };
const row = (id: string, type: ResourceRow["type"], parent_id: string | null, owner_id = "usr_olivia"): ResourceRow =>
  ({ id, type, parent_id, owner_id, label: 0, holds: 0 }) as ResourceRow;
const known = [row("spc_x", "space", null), row("rec_a", "record", "spc_x"), row("tsk_item", "task", null, "usr_noah")];
const find = (id: string): ResourceRow | undefined => known.find((r) => r.id === id);
const register = (principal: { kind: string; id: string }, more: object) =>
  createResourceRegistrar({
    events: [{ name: "task.created", subject: { type: "task", id: "/taskId" } }] as never,
    exists: (id) => find(id) !== undefined,
    resource: find,
  }).register({
    cap: { name: "tasks.create", resource: {} } as never,
    input: {},
    space: "spc_x",
    owner: principal.id,
    principal,
    events: [{ type: "task.created", payload: { taskId: "tsk_new", assigned: { kind: "person", id: "usr_noah" }, source: { kind: "manual", id: "rtn_daily" }, ...more } } as never],
  })[0]!;
const places = (record: string | null): TaskPlaces => ({
  recordOf: () => record,
  projectOn: () => null,
  tasksOn: () => [],
  parentOf: () => null,
  agentOf: () => null,
  madeFrom: () => null,
  openAgent: () => true,
  namedOn: () => [],
  childrenOf: () => [],
  runOf: () => null,
  runsOn: () => [],
  ownerOfChat: () => null,
  chatsOf: () => [],
});

test("the server's item about a routine belongs to the person it is for, outside the Space's access", () => {
  const item = register(HOST, {});
  assert.deepEqual([item.parent_id, item.owner_id], [null, "usr_noah"]);
  const stuck = register(HOST, { source: { kind: "manual", id: "fst_1790000000000" } });
  assert.deepEqual([stuck.parent_id, stuck.owner_id], [null, "usr_noah"], "a fresh start that is stuck: it can name an agent");
});

test("nobody else makes such an item, and other items of the server stay where they were", () => {
  for (const [who, more] of [
    [{ kind: "person", id: "usr_adam" }, {}],
    [{ kind: "service", id: `svc_${"a".repeat(32)}` }, {}],
    [HOST, { source: { kind: "manual", id: "mem_x" } }],
    [HOST, { source: undefined }],
    [HOST, { assigned: { kind: "agent", id: "agt_a" } }],
  ] as const) {
    const made = register(who, more);
    assert.deepEqual([made.parent_id, made.owner_id], ["spc_x", who.id], JSON.stringify([who, more]));
  }
});

test("whoever its person hands the item to is let in, and out again", () => {
  const world = (id: string, grants: object[] = []) => ({ namedOn: () => [{ kind: "person", id }], grantsOn: () => grants as never, resource: find });
  const made = namedChanges(world("usr_adam"), find("tsk_item")!, () => true, "usr_noah", () => "gnt_1");
  assert.deepEqual(made.map((e) => [e.type, e.payload["subject_id"], e.payload["resource_id"]]), [["grant.created", "usr_adam", "tsk_item"]]);
  const gone = namedChanges(world("usr_noah", [{ id: "gnt_1", key: "actor:usr_adam", source: "on-task" }]), find("tsk_item")!, () => false, "usr_noah", () => "gnt_2");
  assert.deepEqual(gone.map((e) => [e.type, e.id]), [["grant.revoked", "gnt_1"]]);
});

test("an agent asks before it files the item where others see it", () => {
  const deps = { places: places(null), find, people: () => [], sees: () => false };
  assert.deepEqual(opensPrivate(deps, { taskId: "tsk_item", recordId: "rec_a" }), ["tsk_item"]);
  assert.deepEqual(opensPrivate(deps, { taskId: "tsk_item", title: "x" }), []);
});
