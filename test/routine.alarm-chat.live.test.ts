// An alarm set in a chat answers in that chat, for the same people who can read it. Where the agent may no longer write there, a new chat is made and its first line says why.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { boot, call, connect, newAgent, seededDir, waitFor } from "./memory-live-kit.ts";

type Thread = { threadId: string; title?: string };
type Message = { body?: string; kind?: string; author?: { kind?: string } };
type Hold = { capName: string; taskId: string };
type Routine = { routineId: string; title: string };

test("an alarm answers where it was set: a project chat, a private chat, and a new chat that says why when the agent was taken out or the project was archived", { timeout: 200_000 }, async (t) => {
  const dir = seededDir();
  let ahead = 0;
  const d = await boot(dir, undefined, undefined, { now: () => Date.now() + ahead });
  t.after(async () => {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  await connect(d);
  const ok = async <T = unknown>(cap: string, input: Record<string, unknown>): Promise<T> => {
    const r = await call(d, cap, input);
    assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data).slice(0, 400)}`);
    return r.data as T;
  };
  const pumped = <T>(f: () => Promise<T | null>): Promise<T> =>
    waitFor(async () => {
      await d.hooks?.pump?.();
      return f();
    }, 40_000) as Promise<T>;
  const agent = await newAgent(d, "Probe");
  const projectId = (await ok<{ projectId: string }>("projects.create", { type: "project", title: "Kitchen", idempotencyKey: "ac-project" })).projectId;
  const chats = async (): Promise<Thread[]> => (await ok<{ threads: Thread[] }>("threads.list", { kind: ["chat"], limit: 50 })).threads;
  const messages = async (threadId: string): Promise<Message[]> => (await ok<{ messages: Message[] }>("chat.messages.list", { threadId })).messages;
  const at = Date.now() + 3_600_000;

  const routines = async (): Promise<Routine[]> => (await ok<{ routines: Routine[] }>("agents.routines.list", { agentId: agent.id })).routines;

  /** a chat in which the agent sets its own alarm */
  const setIn = async (key: string, over: Record<string, unknown>): Promise<string> => {
    const threadId = (await ok<{ thread: Thread }>("threads.start", { kind: "chat", agentIds: [agent.id], idempotencyKey: `${key}-start`, ...over })).thread.threadId;
    const input = { agentId: agent.id, title: `Check ${key}`, at, prompt: `Look at the ${key} oven.`, idempotencyKey: `${key}-alarm` };
    await ok("chat.post", { threadId, body: `TOOL agents_routine_save ${JSON.stringify(input)}`, mentions: [{ kind: "agent", id: agent.id }], idempotencyKey: `${key}-post` });
    await pumped(async () => {
      for (const h of (await ok<{ holds: Hold[] }>("gate.holds.list", { states: ["held"] })).holds) await ok("tasks.act", { taskId: h.taskId, action: "approve" });
      return (await routines()).some((r) => r.title === `Check ${key}`) || null;
    });
    await pumped(async () => (await messages(threadId)).some((m) => m.body?.startsWith("TOOL RESULT ok")) || null);
    return threadId;
  };
  const inProject = await setIn("project", { projectId });
  const inPrivate = await setIn("private", {});
  const left = await setIn("left", {});
  const oldProject = (await ok<{ projectId: string }>("projects.create", { type: "project", title: "Cellar", idempotencyKey: "ac-cellar" })).projectId;
  const inOld = await setIn("archived", { projectId: oldProject });
  await ok("projects.archive", { projectId: oldProject });
  await ok("threads.remove_agent", { threadId: left, agentId: agent.id });
  // the app changing the alarm (no chat behind the call) keeps the chat it was set in
  const mine = (await routines()).find((r) => r.title === "Check private")!;
  await ok("agents.routine.save", { agentId: agent.id, routineId: mine.routineId, title: "Check private", at, prompt: "Look at the private oven.", idempotencyKey: "ac-rename" });

  // the owner's list says which chat each alarm answers in, for the Routines page
  const listed = (await ok<{ routines: (Routine & { answersIn?: string })[] }>("agents.routines.list", { agentId: agent.id })).routines;
  assert.equal(listed.find((r) => r.title === "Check project")?.answersIn, inProject);
  assert.equal(listed.find((r) => r.title === "Check private")?.answersIn, inPrivate);
  // what the page is told before the alarm rings is what the ring then does
  const at_ = (threadId: string): Promise<{ newChat: boolean; threadId?: string; name?: string; shared?: boolean }> => ok("threads.answers_at", { threadId, agentId: agent.id });
  await ok("threads.update", { threadId: inProject, title: "Weekend cooking" });
  assert.deepEqual(await at_(inProject), { newChat: false, threadId: inProject, name: "Weekend cooking", shared: true });
  assert.equal((await at_(inPrivate)).shared, false);
  assert.deepEqual(await at_(left), { newChat: true });
  assert.deepEqual(await at_(inOld), { newChat: true });
  // a main chat that was closed still takes the answer
  const main = (await ok<{ thread: Thread }>("threads.main", { agentId: agent.id, idempotencyKey: "ac-main" })).thread.threadId;
  await ok("threads.close", { threadId: main, idempotencyKey: "ac-close" });
  assert.equal((await at_(main)).newChat, false);
  // a task's chat is opened by whoever may see the task, so it is read by others with one seat in it
  const taskId = (await ok<{ task: { id: string } }>("tasks.create", { kind: "work", title: "Fix the oven", assigned: { kind: "agent", id: agent.id }, idempotencyKey: "ac-task" })).task.id;
  const taskChat = (await ok<{ thread: Thread }>("chat.start", { kind: "chat", agentIds: [agent.id], scopeType: "task", scopeId: taskId, title: "Fix the oven", idempotencyKey: "ac-task-chat" })).thread.threadId;
  assert.deepEqual(await at_(taskChat), { newChat: false, threadId: taskChat, name: "Fix the oven", shared: true });
  // an alarm set in a channel answers in a reply thread: it is named and read as the channel
  const channel = (await ok<{ channel: { channelId: string; name: string; mainThreadId: string } }>("channels.create", { name: "oven-watch", visibility: "public", idempotencyKey: "ac-channel" })).channel;
  await ok("threads.add_agent", { threadId: channel.mainThreadId, agentId: agent.id });
  const asked = (await ok<{ message: { messageId: string } }>("chat.post", { threadId: channel.mainThreadId, body: "when is it done?", idempotencyKey: "ac-ask" })).message.messageId;
  const reply = (await ok<{ thread: Thread }>("chat.thread", { threadId: channel.mainThreadId, messageId: asked })).thread.threadId;
  assert.deepEqual(await at_(reply), { newChat: false, threadId: reply, name: "#oven-watch", shared: true });
  await ok("channels.archive", { channelId: channel.channelId, idempotencyKey: "ac-arch" });
  assert.deepEqual(await at_(reply), { newChat: true });
  const count = async (threadId: string): Promise<number> => (await messages(threadId)).filter((m) => m.author?.kind === "agent").length;
  const before = { project: await count(inProject), private: await count(inPrivate), left: await count(left), archived: await count(inOld) };
  const known = new Set((await chats()).map((c) => c.threadId));
  ahead = 3_700_000;

  await pumped(async () => (await count(inProject)) > before.project || null);
  await pumped(async () => (await count(inPrivate)) > before.private || null);
  /** the new chat one alarm got, once the answer is in it */
  const newChat = async (title: string): Promise<Message> => {
    const chat = await pumped(async () => (await chats()).find((c) => !known.has(c.threadId) && c.title === title) ?? null);
    await pumped(async () => (await count(chat.threadId)) > 0 || null);
    return (await messages(chat.threadId))[0]!;
  };
  const taken = await newChat("Check left");
  assert.equal(taken.kind, "system");
  assert.equal(taken.body, "This alarm was set in another chat. Probe is no longer in that chat, so the answer is here.");
  assert.equal(await count(left), before.left, "nothing is said in the chat the agent was taken out of");
  assert.equal((await newChat("Check archived")).body, "This alarm was set in a project that is now archived, so the answer is here.");
  assert.equal(await count(inOld), before.archived, "nothing is said in the archived project");
  assert.equal((await chats()).filter((c) => !known.has(c.threadId) && c.threadId !== main).length, 2, "only the chats that could not be used got a new one");
});
