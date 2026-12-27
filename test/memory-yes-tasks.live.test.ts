// A remembered fact in a task or a shared memory: its person is asked only when their yes is enough (the same for chats: memory-yes.live.test.ts).
import assert from "node:assert/strict";
import test from "node:test";
import { as } from "./support/people.ts";
import { ok, pumped } from "./support/model-space.ts";
import { channels, chat, key, NOT_OPEN, order, turn, world } from "./support/words-world.ts";
import type { Call, World } from "./support/words-world.ts";

const remember: Call = ["memory_remember", { layer: "person", kind: "decision", text: "Walk away limit is 351k" }];
const search: Call = ["memory_search", { q: "walk away limit" }];
const holds = async (w: World): Promise<Array<{ taskId: string }>> => (await ok(w.d, w.owner.token, "gate.holds.list", { states: ["held"] })).holds;

/** The fact is saved in one chat; in another, which may ask, the agent looks it up and makes the call. */
async function ask(w: World, before: Call[], call: Call): Promise<string> {
  await turn(w, await chat(w), ...before, remember);
  const threadId = await chat(w);
  await ok(w.d, w.owner.token, "threads.set_mode", { threadId, mode: "ask" });
  const id = await order(w, threadId, search, call);
  return pumped(w.d, "a question or an answer", async () => ((await holds(w)).length > 0 ? "asked" : (w.gave.get(id) ?? null)));
}

/** The person presses Allow on the one question there is. */
async function allow(w: World): Promise<void> {
  const { taskId } = (await holds(w))[0]!;
  const { digest } = (await ok(w.d, w.owner.token, "tasks.get", { taskId })).task;
  const yes = await as(w.d, w.owner.token)("tasks.act", { taskId, action: "approve", digest, ...key() } as never);
  assert.equal(yes.status, 200, JSON.stringify(yes.data));
}

const T = "Walk away limit is 351k";
const forNoah = (w: World, title: string) => ({ title, assigned: { kind: "person", id: w.noah.id }, ...key() });
const noahReads = async (w: World): Promise<boolean> => /351k/.test(JSON.stringify(await ok(w.d, w.noah.token, "tasks.list", { scope: "mine" })));
const changes: Array<[string, (w: World) => Promise<Call>]> = [
  ["a new task for a colleague", async (w) => ["tasks_create", forNoah(w, T)]],
  ["the title of a colleague's task", async (w) => ["tasks_update", { taskId: (await ok(w.d, w.owner.token, "tasks.create", forNoah(w, "Plain"))).task.id, title: T, ...key() }]],
];
for (const [what, call] of changes) {
  test(`a fact from a closed channel in ${what} is refused and nobody is asked`, { timeout: 100_000 }, () =>
    world(async (w) => {
      const { read } = await channels(w);
      assert.match(await ask(w, [read], await call(w)), NOT_OPEN);
      assert.equal(await noahReads(w), false);
    }),
  );
  test(`a private fact in ${what} is asked about, and a yes lets it through`, { timeout: 100_000 }, () =>
    world(async (w) => {
      await channels(w);
      assert.equal(await ask(w, [], await call(w)), "asked");
      assert.equal(await noahReads(w), false, "not before the yes");
      await allow(w);
      assert.equal(await noahReads(w), true);
    }),
  );
}

test("a shared memory corrected with a fact from a closed channel is refused and nobody is asked", { timeout: 100_000 }, () =>
  world(async (w) => {
    const { read } = await channels(w);
    const made = JSON.stringify(await ok(w.d, w.owner.token, "memory.remember", { layer: "space", kind: "decision", text: "Lunch is at noon" }));
    const factId = /fct_[A-Za-z0-9]+/.exec(made)?.[0] ?? assert.fail(made);
    assert.match(await ask(w, [read], ["memory_fact_correct", { factId, text: T }]), NOT_OPEN);
  }),
);
