// An agent whose turn ended without the news of it stops reading as working by itself, and one that really works is left alone. On a real server: test/question-answered-working.live.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { settleWorking } from "../working-count.ts";
import { harness } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";

async function setup(working: number, open: number) {
  const hn = harness();
  const create = handlers["agents.create"] as unknown as (c: Harness["ctx"], i: object) => Promise<{ agent: { agentId: string } }>;
  const id = (await create(hn.ctx, { name: "Pip", role: "Use me.", idempotencyKey: "c1" })).agent.agentId;
  const s = { open, asked: 0 };
  hn.world.answer("host.hook.call.engine.open_turns", () => {
    s.asked++;
    return { open: s.open > 0 ? { [id]: s.open } : {} };
  });
  const set = (n: number, at: number) => hn.ctx.db.run("UPDATE agents_agent SET working = ?, lastActiveAt = ? WHERE id = ?", n, at, id);
  set(working, 1);
  const seen = new Map<string, string>();
  return { s, id, set, look: () => settleWorking(hn.ctx as never, seen), count: () => hn.rows("SELECT working FROM agents_agent WHERE id = ?", id)[0]!["working"] };
}

test("an agent that counts a turn the engine does not have is put right on the second look", async () => {
  const w = await setup(2, 1);
  assert.deepEqual(await w.look(), []);
  assert.equal(w.count(), 2, "the news may still be on its way");
  assert.deepEqual(await w.look(), [w.id]);
  assert.equal(w.count(), 1, "the turn it really has still counts");
  assert.deepEqual(await w.look(), []);
});

test("something happened between the two looks: it is looked at again first", async () => {
  const w = await setup(1, 0);
  await w.look();
  w.set(1, 2);
  assert.deepEqual(await w.look(), []);
  assert.equal(w.count(), 1);
});

test("the count is never raised, and the engine is not asked when nobody works", async () => {
  const w = await setup(1, 3);
  await w.look();
  await w.look();
  assert.equal(w.count(), 1);
  w.set(0, 3);
  w.s.asked = 0;
  await w.look();
  await w.look();
  assert.deepEqual([w.count(), w.s.asked], [0, 0]);
});
