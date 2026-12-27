// A remembered fact in a post or in the title of a task waits for its person when somebody who gets it may not open the fact.
import test from "node:test";
import assert from "node:assert/strict";
import { world } from "./handed-facts-kit.ts";

test("a post in a chat a guest reads waits when it holds the fact, and goes through when it does not", { timeout: 120_000 }, async (t) => {
  const w = await world(t, "space");
  const open = await w.ok("chat.start", { kind: "chat", agentIds: [w.agent.id] });
  const threadId = open["thread"].threadId as string;
  await w.ok("threads.members.add", { threadId, personId: "usr_tess" });
  const posted = (s: string) => w.q("chat_message", "SELECT 1 AS x FROM chat_message WHERE thread = ? AND body LIKE ?", threadId, `%${s}%`).length;
  await w.sayIn(w.thread, w.tool("chat_post", { threadId, body: "We are open on Monday." }), () => posted("Monday") > 0);
  assert.deepEqual([posted("Monday"), w.holds(w.thread).length], [1, 0]);
  await w.sayIn(w.thread, w.tool("chat_post", { threadId, body: "You pay 4711 from May." }), () => posted("4711") > 0);
  assert.deepEqual([posted("4711"), w.holds(w.thread).length], [0, 1]);
});

// A question is kept as a task too (made by the person), so only the tasks the agent made are counted.
test("a task whose title holds a private fact waits before a colleague gets it", { timeout: 120_000 }, async (t) => {
  const w = await world(t, "person", "usr_noah");
  const tasks = () => w.q("tasks_core", "SELECT id FROM tasks_core WHERE created_by LIKE 'agt_%'").length;
  const before = tasks();
  await w.sayIn(w.thread, w.tool("tasks_create", { title: "Zebrafish Corp pays 4711", assigned: { kind: "person", id: "usr_noah" } }), () => tasks() > before);
  assert.equal(tasks(), before, "no task was made before the yes");
  assert.equal(w.holds(w.thread).length, 1);
});

test("a private fact posted in an open channel waits before a colleague reads it", { timeout: 120_000 }, async (t) => {
  const w = await world(t, "person", "usr_noah");
  const made = await w.ok("channels.create", { name: "sales", visibility: "public" });
  const threadId = String(/thr_[A-Za-z0-9]+/.exec(JSON.stringify(made))?.[0]);
  const posted = () => w.q("chat_message", "SELECT 1 AS x FROM chat_message WHERE thread = ?", threadId).length;
  const before = posted();
  await w.sayIn(w.thread, w.tool("chat_post", { threadId, body: "Zebrafish Corp pays 4711" }), () => posted() > before);
  assert.deepEqual([(await w.said(threadId)).includes("4711"), w.holds(w.thread).length], [false, 1]);
});

test("a task made from a message in a private chat is judged by who reads the task, so a private fact in its title waits", { timeout: 120_000 }, async (t) => {
  const w = await world(t, "person", "usr_noah");
  const tasks = () => w.q("tasks_core", "SELECT id FROM tasks_core WHERE created_by LIKE 'agt_%'").length;
  const before = tasks();
  const messageId = String(w.q("chat_message", "SELECT id FROM chat_message WHERE thread = ? AND body LIKE ?", w.thread, "What is the price%")[0]!["id"]);
  await w.go(w.thread, w.tool("chat_make_task", { threadId: w.thread, messageId, title: "Lunch on Monday", ...w.key() }));
  assert.deepEqual([tasks() - before, w.holds(w.thread).length], [1, 0], "a task without the fact is made at once");
  await w.go(w.thread, w.tool("chat_make_task", { threadId: w.thread, messageId, title: "Zebrafish Corp pays 4711", ...w.key() }));
  assert.deepEqual([tasks() - before, w.holds(w.thread).length], [1, 1], "the one with the fact waits");
});
