// Deny in a chat, against the real tasks.act: the request is closed, not left open for want of a reason.
import test from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../ui/src/v2/clock.ts";
import { createLiveProvider } from "../ui/src/v2/provider/live.ts";
import type { LiveClient } from "../ui/src/v2/provider/types.ts";
import { harness } from "../modules/tasks/fixtures/db.ts";
import { bob, newTask } from "../modules/tasks/fixtures/seed.ts";
import { findTask } from "../modules/tasks/projections.ts";
import { maps } from "../ui/src/v2/room/live.ts";

test("Deny on a held request in a chat closes it, and puts no reason in the mouth of the person", async () => {
  const h = harness();
  const made = await h.call("tasks.create", newTask({ kind: "approve", assigned: bob, title: "Share the price list" }), { id: bob.id });
  const id = made.task.id as string;
  const client: LiveClient = { call: (cap, input) => h.call(cap, input, { id: bob.id }) };
  const data = createLiveProvider(client, maps, createTestClock());
  await data.act("room.answer", { thread: "th_1", ask: "ask:" + id, answer: "no" });
  assert.equal(findTask(h.db, id)!.state, "canceled");
  const hist = await h.call("tasks.history", { taskId: id }, { id: bob.id });
  assert.doesNotMatch(JSON.stringify(hist.entries), /Not now|Not allowed/);
});
