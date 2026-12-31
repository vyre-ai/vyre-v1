import test from "node:test";
import assert from "node:assert/strict";
import { askTask } from "./room/ask-task.ts";
import type { LiveCall } from "./provider/types.ts";
import { sharedAsk } from "./shared-ask.ts";

const me = { kind: "person", id: "usr_me" };
const admins = { kind: "role", id: "admin" };

test("an ask is shared when a role or a group holds the step it is at now", () => {
  assert.equal(sharedAsk({ state: "awaiting_approval", assigned: me, approver: admins }), true);
  assert.equal(sharedAsk({ state: "in_review", assigned: me, reviewer: { kind: "group", id: "grp_1" } }), true);
  assert.equal(sharedAsk({ state: "todo", assigned: admins }), true);
  assert.equal(sharedAsk({ state: "todo", assigned: me, approver: admins }), false, "the approver's turn has not come");
  assert.equal(sharedAsk({ state: "awaiting_approval", assigned: me, approver: me }), false);
  assert.equal(sharedAsk(undefined), false);
});

test("the card of a key, a service or access has no cross when several people can answer it", async () => {
  const find = (assigned: unknown) => askTask((() => Promise.resolve({ tasks: [{ id: "tk_1", state: "todo", assigned }] })) as unknown as LiveCall, "req_1");
  assert.deepEqual(await find(me), { task: "tk_1" });
  assert.deepEqual(await find(admins), {});
});
