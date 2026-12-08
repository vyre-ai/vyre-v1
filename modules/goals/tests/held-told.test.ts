// A held check-in is never visible as held before the owner is told (CI flake in test/goals.wake-fail.live.test.ts: the wake row read "waiting" while the Needs-you item was still being written).
import test from "node:test";
import assert from "node:assert/strict";
import { LEAD, host, labGoal, step, world } from "../fixtures/world.ts";

test("the owner's Needs-you item is written before the wake-up reads as waiting", async () => {
  const seen: string[][] = [];
  // eslint-disable-next-line prefer-const
  let w: ReturnType<typeof world>;
  w = world({
    count: 10,
    fakes: {
      "tasks.create": (i) => {
        if (i.kind !== "unblock") return { task: { id: `tsk_${seen.length}_plan` } };
        seen.push((w.db.all("SELECT state FROM goals_wake") as Array<{ state: string }>).map((r) => r.state));
        return { task: { id: "tsk_told" } };
      },
    },
  });
  const { goal } = await w.call("goals.create", labGoal({ plan: [step("a", "Remind Lab 7")] }));
  const first = w.woken()[0]!;
  await w.call(
    "goals.wake_claim",
    { goalId: first.payload.goalId, wakeId: first.payload.wakeId, attempt: first.payload.attempt },
    host,
  );
  await w.turn("turn.failed", { turnId: "trn_a", threadId: goal.threadId, agentId: LEAD, code: "engine.vault_locked" });
  assert.equal(seen.length, 1, "the owner was told once");
  assert.ok(!seen[0]!.includes("waiting"), `no wake-up read "waiting" when the telling began: ${JSON.stringify(seen)}`);
  assert.equal(
    (w.db.all("SELECT state FROM goals_wake WHERE state = 'waiting'") as unknown[]).length,
    1,
    "then it is held",
  );
});
