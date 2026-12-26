// Words moved to another chat stay closed there, and a yes lets out exactly what it was asked about (Guard, 24 Dec).
import assert from "node:assert/strict";
import test from "node:test";
import { as } from "./support/people.ts";
import { ok, pumped } from "./support/model-space.ts";
import { ANSWER, asked, bodies, carry, fresh, key, qs, settle, setup, turn, world } from "./carried-words-kit.ts";
import type { Call, Task, Opened, World } from "./carried-words-kit.ts";

for (const [name, relay] of [
  ["posted in another chat", (w: World, c2: string): Call => ["chat_post", { threadId: c2, body: "relayed sourcewords one", ...key() }]],
  ["nudged in another chat", (w: World, c2: string): Call => ["threads_poke", { threadId: c2, agentId: w.agent, note: "relayed sourcewords one" }]],
  ["made into a task", (w: World): Call => ["tasks_create", { title: "relayed sourcewords one", assigned: { kind: "agent", id: w.agent }, ...key() }]],
] as const)
  test(`words ${name} are still closed there`, { timeout: 400_000 }, () => world(async (w) => {
    const { call, src, noah } = await setup(w);
    const [c1, c2] = [await fresh(w), await fresh(w)];
    await turn(w, c1, ["chat_messages_list", { threadId: src.mainThreadId }], relay(w, c2));
    for (const t of await qs(w)) await call("tasks.act", { taskId: t.id, action: "approve", ...key() });
    let place = c2;
    if (name === "made into a task") {
      const task = (await call<{ tasks: Task[] }>("tasks.list", { scope: "all", limit: 100 })).tasks.find((t) => t.title.includes("relayed"));
      assert.ok(task, "the task was made");
      place = (await call<Opened>("tasks.get", { taskId: task.id })).task.threadId;
    }
    await turn(w, place, carry(w, "sourcewords sent on"));
    await settle(w, "the agent wrote or asked", async () => (await noah()).includes("sourcewords sent on") || (await qs(w)).length > 0);
    assert.ok(!(await noah()).includes("sourcewords sent on"), "Noah got the words with no question about them");
    assert.ok((await asked(w)).includes("chat.start"));
  }));

test("somebody taken out of a closed channel: what was read for them there stays closed", { timeout: 400_000 }, () => world(async (w) => {
  const { call, mia, src, noah } = await setup(w);
  const { threadId } = (await ok(w.d, mia.token, "chat.start", { kind: "chat", agentIds: [w.agent] })).thread;
  await ok(w.d, mia.token, "threads.set_mode", { threadId, mode: "ask" });
  const mine = async (order: string, ...calls: Call[]): Promise<unknown> => {
    const answered = async (): Promise<number> => (await bodies(w, mia.token, threadId)).filter((b) => ANSWER.test(b)).length;
    const before = await answered();
    w.orders.set(order, calls);
    await ok(w.d, mia.token, "chat.post", { threadId, body: `Order ${order} please`, mentions: [{ kind: "agent", id: w.agent }] });
    return pumped(w.d, `the answer to order ${order}`, async () => ((await answered()) > before || (await qs(w, mia.token)).length > 0 ? true : null));
  };
  await mine("905", ["chat_messages_list", { threadId: src.mainThreadId }]);
  assert.equal((await qs(w, mia.token)).length, 0, "reading asks nothing");
  await call("channels.members.remove", { channelId: src.channelId, personId: mia.id });
  assert.notEqual((await as(w.d, mia.token)("chat.messages.list", { threadId: src.mainThreadId })).status, 200, "Mia is out");
  const saying = async (): Promise<string[]> => (await bodies(w, mia.token, threadId)).filter((b) => b.includes("sourcewords"));
  const said = await saying();
  await mine("906", carry(w, "sourcewords after leaving"));
  assert.ok(!(await noah()).includes("sourcewords after leaving"), "Noah got the words with no question about them");
  // it is refused at the door, not put to Mia: the question itself would show her words she can not open now
  const refused = w.d.db!.all("SELECT * FROM audit_row").map((r) => JSON.stringify(r)).filter((r) => r.includes("not_open_to_asker"));
  assert.ok(refused.length > 0 && refused.every((r) => r.includes("chat.start")), "the write is refused because the source is closed to Mia");
  assert.ok(!refused.join().includes("sourcewords"), "the refusal does not keep the words");
  assert.deepEqual(await qs(w, mia.token), [], "Mia gets no question with the words in it");
  assert.deepEqual(await qs(w), [], "nothing waits for the owner either");
  // what was answered while she was still in the channel stays; nothing new says the words
  assert.deepEqual(await saying(), said, "the new answer does not say the words");
}));

test("words passed on through two chats are still closed", { timeout: 400_000 }, () => world(async (w) => {
  const { src, noah } = await setup(w);
  const [a, b, c] = [await fresh(w), await fresh(w), await fresh(w)];
  await turn(w, a, ["chat_messages_list", { threadId: src.mainThreadId }], ["chat_post", { threadId: b, body: "hop sourcewords one", ...key() }]);
  await turn(w, b, ["chat_post", { threadId: c, body: "hop sourcewords one", ...key() }]);
  await turn(w, c, carry(w, "sourcewords by two hops"));
  await settle(w, "the agent wrote or asked", async () => (await noah()).includes("sourcewords by two hops") || (await qs(w)).length > 0);
  assert.ok(!(await noah()).includes("sourcewords by two hops"), "Noah got the words with no question about them");
}));
