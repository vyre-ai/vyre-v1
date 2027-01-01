// The third time, one card for that person; Keep gives back the chat and the agent to them only.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import { alice, bob, engine } from "../fixtures/seed.ts";
import { consumers, hostCalls } from "../impl.ts";

test("the third time the person is asked once; only their press finds the chat and the agent; a failed card is made on the next delivery", async () => {
  const asked: Array<Record<string, unknown>> = [];
  let down = true;
  const h = harness({
    calls: {
      "tasks.create": (input) => {
        if (down) throw new Error("tasks are not up");
        return (asked.push(input as Record<string, unknown>), { task: { id: "tsk_1" } });
      },
    },
  });
  const done = (turnId: string) =>
    h.consumer(engine, async (ctx) => consumers["automations.repeats"].run(ctx as never, { payload: { turnId, threadId: "thr_1", agentId: "agt_1", askedBy: alice.id, did: ["invoice_create", "mail_send"] } }));
  await done("t1");
  await done("t2");
  assert.equal(asked.length, 0);
  await assert.rejects(done("t3"));
  down = false;
  await done("t3");
  await done("t4");
  assert.equal(asked.length, 1);
  assert.deepEqual(asked[0]!["assigned"], { kind: "person", id: alice.id });
  assert.deepEqual(asked[0]!["source"], { kind: "chat", id: "thr_1" });
  const yes = (person: string, taskId = "tsk_1") => h.consumer(engine, async (ctx) => hostCalls["automations.repeat_yes"](ctx as never, { taskId, person }));
  assert.deepEqual(await yes(alice.id), { threadId: "thr_1", agentId: "agt_1" });
  assert.equal(await yes(bob.id), null);
  assert.equal(await yes(alice.id, "tsk_other"), null);
});
