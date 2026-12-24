// A check-in the pause of all AI stopped: the goal says why it waits, nobody is asked for anything, and lifting the pause asks the check-in again, once.
import test from "node:test";
import assert from "node:assert/strict";
import { onCleared } from "../handlers/events.ts";
import { getGoal } from "../projections.ts";
import { LEAD, host, labGoal, step, world } from "../fixtures/world.ts";

test("a goal waits while AI is paused, without a card, and its check-in is asked again once when the pause is lifted", async () => {
  const w = world({ count: 10 });
  const { goal } = await w.call("goals.create", labGoal({ plan: [step("a", "Remind Lab 7")] }));
  const first = w.woken()[0]!.payload;
  await w.call("goals.wake_claim", { goalId: first["goalId"], wakeId: first["wakeId"], attempt: first["attempt"] }, host);
  const asked = w.woken().length;
  const cards = w.state.tasks.size;
  await w.turn("turn.failed", { turnId: "trn_a", threadId: goal.threadId, agentId: LEAD, code: "engine.ai_paused" });
  const g = getGoal(w.db, goal.id)!;
  assert.equal(g.status, "waiting");
  assert.match(g.statusReason ?? "", /^Not being worked: AI is paused in this Space\./i);
  assert.equal(w.state.tasks.size, cards, "the owner cannot lift it, so no card asks them");
  await w.sweep();
  assert.equal(w.woken().length, asked, "not asked again every minute");
  // the next planned check-in asks once, which saves a goal whose refusal was saved just after the pause was lifted. The engine refuses it before any AI call
  w.tick(24 * 3_600_000);
  await w.sweep();
  await w.sweep();
  assert.equal(w.woken().length, asked + 1, "once for a planned check-in, never more");
  const again = w.woken().at(-1)!.payload;
  await w.call("goals.wake_claim", { goalId: again["goalId"], wakeId: again["wakeId"], attempt: again["attempt"] }, host);
  await w.turn("turn.failed", { turnId: "trn_b", threadId: goal.threadId, agentId: LEAD, code: "engine.ai_paused" });
  assert.match(getGoal(w.db, goal.id)!.statusReason ?? "", /AI is paused in this Space\./i);
  assert.equal(w.state.tasks.size, cards, "still no card");
  await onCleared(w.ctx(host), { name: "vault.item_created", payload: { itemId: "vit_1", kind: "api_key" } });
  assert.equal(w.woken().length, asked + 1, "a new AI account lifts no pause");
  assert.deepEqual(await w.aiResumed(), [goal.id]);
  assert.equal(w.woken().length, asked + 2);
  assert.deepEqual(await w.aiResumed(), [], "told twice, asked once");
  assert.equal(w.woken().length, asked + 2);
});
