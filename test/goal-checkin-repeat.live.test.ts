// An agent asks to post a check-in, and asks again with other words before the person answered, on a real server: one request waits, it shows the new words, and a yes to the old ones sends nothing.
import assert from "node:assert/strict";
import test from "node:test";
import { chat, key, nextOrder, qs, world } from "./carried-words-kit.ts";
import type { Task } from "./carried-words-kit.ts";
import { goals } from "./goal-rename-kit.ts";
import { as } from "./support/people.ts";
import { ok, pumped } from "./support/model-space.ts";

test("a check-in asked again changes the request that waits", { timeout: 400_000 }, () => world(async (w) => {
  const { call, make } = goals(w);
  const [one, two] = [await make({ start: true }), await make({ start: true })];
  const c = await chat(w);
  await ok(w.d, w.owner.token, "threads.set_mode", { threadId: c, mode: "ask" });
  const card = async (id: string): Promise<{ digest?: string; blocks: unknown[] }> => (await call("tasks.get", { taskId: id })).task;
  const waiting = async (words: string): Promise<Task[]> => {
    const all = await qs(w);
    const shows = await Promise.all(all.map(async (t) => JSON.stringify((await card(t.id)).blocks).includes(words)));
    return all.filter((_, i) => shows[i]);
  };
  const posted = async (words: string): Promise<boolean> => JSON.stringify(await call("chat.messages.list", { threadId: one.threadId })).includes(words);
  const ask = async (goalId: string, words: string): Promise<string> => {
    const order = nextOrder(); // sent without waiting for an answer: a repeat opens no new request, so the card itself tells when it came
    w.orders.set(order, [["goals_checkin_post", { goalId, summary: words }]]);
    await ok(w.d, w.owner.token, "chat.post", { threadId: c, body: `Order ${order} please`, mentions: [{ kind: "agent", id: w.agent }] });
    return pumped(w.d, `the request with "${words}"`, async () => (await waiting(words))[0]?.id ?? null);
  };
  const allow = (taskId: string, digest?: string) => as(w.d, w.owner.token)("tasks.act" as never, { taskId, action: "approve", ...(digest === undefined ? {} : { digest }), ...key() } as never);

  const first = await ask(one.id, "Words one");
  const old = (await card(first)).digest;
  assert.equal(await ask(one.id, "Words two"), first, "the same request took the new words");
  assert.equal((await qs(w)).length, 1, "one request, not two");
  assert.deepEqual(await waiting("Words one"), [], "the old words are gone from the card");

  const late = await allow(first, old);
  assert.notEqual(late.status, 200, "a yes to the old words");
  assert.equal(await posted("Words"), false, "nothing was sent");

  const other = await ask(two.id, "Cook words");
  assert.notEqual(other, first, "another goal is a request of its own");
  assert.equal((await qs(w)).length, 2);

  const yes = await allow(first, (await card(first)).digest);
  assert.equal(yes.status, 200, JSON.stringify(yes.data).slice(0, 400));
  await pumped(w.d, "the new words in the goal", async () => ((await posted("Words two")) ? true : null));
  assert.equal(await posted("Words one"), false, "the old words were never sent");
  assert.deepEqual((await qs(w)).map((t) => t.id), [other], "the other request still waits");
}));
