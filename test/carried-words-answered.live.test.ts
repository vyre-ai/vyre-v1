// Words read from a closed place, further on: what a second agent read for the first one stays closed, and after a yes the agent goes on answering the person who got the message.
import assert from "node:assert/strict";
import test from "node:test";
import { as } from "./support/people.ts";
import { ok, pumped } from "./support/model-space.ts";
import { ANSWER, asked, bodies, carry, fresh, key, nextOrder, qs, settle, setup, turn, world } from "./carried-words-kit.ts";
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

test("what a second agent read for the first one is closed for the first one too", { timeout: 400_000 }, () => world(async (w) => {
  const { call, src, noah } = await setup(w);
  const other = (await call<{ agent: { agentId: string } }>("agents.create", { name: "Second", role: "Helps", sharing: "everyone" })).agent.agentId;
  await call("channels.agents.add", { channelId: src.channelId, agentId: other });
  const c = await fresh(w);
  w.orders.set("905", [["chat_messages_list", { threadId: src.mainThreadId }]]);
  const answer = await turn(w, c, ["handoff", { threadId: c, toAgentId: other, note: "Order 905 please", ...key() }]);
  const handed = /"threadId":"(thr_\w+)"/.exec(answer)?.[1];
  assert.ok(handed, "the work was handed over");
  await settle(w, "the second agent answered", async () => (await bodies(w, w.owner.token, handed)).some((b) => /TOOL RESULT/.test(b)));
  await turn(w, c, carry(w, "sourcewords back"));
  await settle(w, "the first agent wrote or asked", async () => (await noah()).includes("sourcewords back") || (await qs(w)).length > 0);
  assert.ok(!(await noah()).includes("sourcewords back"), "Noah got the words with no question about them");
}));

test("after a yes, the agent goes on answering the person who got the message", { timeout: 400_000 }, () => world(async (w) => {
  const { call, src, noah } = await setup(w);
  const c = await fresh(w);
  await turn(w, c, ["chat_messages_list", { threadId: src.mainThreadId }], carry(w, "line for noah"));
  const first = await qs(w);
  assert.equal(first.length, 1, "the write is asked about");
  for (const t of first) await call("tasks.act", { taskId: t.id, action: "approve", ...key() });
  await settle(w, "the line arrived", async () => (await noah()).includes("line for noah"));
  const { threads } = (await as(w.d, w.noah.token)("threads.list", {})).data as { threads: Array<{ threadId: string }> };
  const chat = threads.find((t) => JSON.stringify(t).includes("line for noah"));
  assert.ok(chat, "Noah has the chat");
  const order = nextOrder();
  w.orders.set(order, [["tasks_create", { title: "noah plain", ...key() }]]);
  const replies = async (): Promise<string[]> => (await bodies(w, w.noah.token, chat.threadId)).filter((b) => ANSWER.test(b));
  const before = (await replies()).length;
  await ok(w.d, w.noah.token, "chat.post", { threadId: chat.threadId, body: `Order ${order} please`, mentions: [{ kind: "agent", id: w.agent }] });
  const reply = await pumped(w.d, "the agent answers Noah", async () => (await replies())[before] ?? null);
  assert.match(reply, /TOOL RESULT/, "the agent refused to answer");
}));
