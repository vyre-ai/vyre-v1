// A remembered fact in a post for others: its person is asked only when their yes is enough. A fact from a closed channel is refused before anybody is asked, for the chat's own check would refuse it after the yes.
import assert from "node:assert/strict";
import test from "node:test";
import { as } from "./support/people.ts";
import { ok, pumped } from "./support/model-space.ts";
import { bodies, channels, chat, key, NOT_OPEN, order, turn, world } from "./support/words-world.ts";
import type { Call, World } from "./support/words-world.ts";

const remember: Call = ["memory_remember", { layer: "person", kind: "decision", text: "Walk away limit is 351k" }];
const search: Call = ["memory_search", { q: "walk away limit" }];
const holds = async (w: World): Promise<Array<{ taskId: string }>> => (await ok(w.d, w.owner.token, "gate.holds.list", { states: ["held"] })).holds;
const seen = async (w: World, open: string): Promise<boolean> => /351k/.test((await bodies(w, w.noah.token, open)).join("\n"));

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

test("a private fact made from nothing closed is asked about, and a yes posts it", { timeout: 100_000 }, () =>
  world(async (w) => {
    const { open } = await channels(w);
    assert.equal(await ask(w, [], ["chat_post", { threadId: open, body: "Walk away limit is 351k", ...key() }]), "asked");
    assert.equal(await seen(w, open), false, "not before the yes");
    await allow(w);
    assert.equal(await seen(w, open), true);
  }),
);

for (const [what, call] of [
  ["a post", (_w: World, open: string): Call => ["chat_post", { threadId: open, body: "Walk away limit is 351k", ...key() }]],
  ["a poke", (w: World, open: string): Call => ["threads_poke", { threadId: open, agentId: w.agent, note: "Walk away limit is 351k" }]],
] as const)
  test(`a fact from a closed channel in ${what} is refused and nobody is asked`, { timeout: 100_000 }, () =>
    world(async (w) => {
      const { open, read } = await channels(w);
      assert.match(await ask(w, [read], call(w, open)), NOT_OPEN);
      assert.equal(await seen(w, open), false);
    }),
  );
