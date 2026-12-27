// Words an agent had not finished are checked like a finished answer: Stop must not put them in front of somebody who may not open what they rest on (examiner, 23 Dec 2026). A booted daemon, a
// scripted model that reads a task Noah cannot see, says what it found and is stopped.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, clock, connect, seededDir, waitFor } from "./memory-live-kit.ts";
import { okAs, PEOPLE, providerFetch } from "./vault-turn-asker-kit.ts";

const [noah, owner] = ["usr_noah", "usr_olivia"] as const;
const SECRET = "The walk-away number is 310k.";
let task = "";

let said310 = false;
let looked = "";
let running = "";
const engine = (async () => {
  const waiting = new Map<string, (r: unknown) => void>();
  let release: () => void = () => {};
  return {
    warm: true,
    async *send(input: { threadId: string; trigger?: { body?: string } }) {
      if (String(input.trigger?.body ?? "").includes("Look")) {
        running = input.threadId; // not the turn the private task's own agent gets
        for (const [id, name, args] of [["c0", "tool_search", { query: "tasks get" }], ["c1", "tasks_get", { taskId: task }]] as const) {
          const got = new Promise((resolve) => waiting.set(id, resolve));
          yield { type: "tool_call", id, name, input: args };
          looked = JSON.stringify(await got);
        }
        yield { type: "text", text: "I looked." };
      } else if (String(input.trigger?.body ?? "").includes("Tell us")) {
        yield { type: "text", text: SECRET };
        said310 = true; // the words are with the daemon once the generator is asked for more
        await new Promise<void>((r) => (release = r)); // still working when Stop is pressed
      } else yield { type: "text", text: "Fine." };
      yield { type: "done" };
    },
    sendToolResult(id: string, r: unknown) { waiting.get(id)?.(r); },
    inject() {},
    async cancel() { release(); },
    async close() {},
  };
}) as never;

// A task for Olivia's own private agent: Noah may not open it. Each test proves that first, or there is nothing to hide.
async function closedTask(d: Awaited<ReturnType<typeof boot>>): Promise<string> {
  const diary = (await okAs(d, owner, "agents.create", { name: "Diary", role: "Helps", sharing: "me", idempotencyKey: key() })).agent.agentId as string;
  const id = (await okAs(d, owner, "tasks.create", { title: "Henderson limit", assigned: { kind: "agent", id: diary }, idempotencyKey: key() })).task.id as string;
  await assert.rejects(okAs(d, noah, "tasks.get", { taskId: id }), "Noah may not open the task");
  return id;
}

const session = (h: Record<string, string | undefined>) => {
  const id = String(h["authorization"] ?? "").replace(/^Bearer /, "");
  if (id.startsWith("agt_")) {
    const [agent, actingFor] = id.split("+");
    return { space: "spc_core", principal: { kind: "agent", id: agent }, actingFor, device: "mac" };
  }
  return { space: "spc_core", principal: { kind: "person", id: PEOPLE.includes(id) ? id : owner }, device: "mac" };
};
let n = 0;
const key = (): string => `pas${++n}`;

test("Stop halfway: words resting on something Noah may not open never reach the shared chat", async () => {
  const d = await boot(seededDir(), engine, undefined, { providerFetch, session } as never);
  try {
    await connect(d);
    const agent = (await okAs(d, owner, "agents.create", { name: "Team", role: "Helps", sharing: "everyone", idempotencyKey: key() })).agent.agentId as string;
    task = await closedTask(d);
    const ch = (await okAs(d, owner, "channels.create", { name: "ops", visibility: "invite", memberIds: [], idempotencyKey: key() })).channel as { channelId: string; mainThreadId: string };
    await okAs(d, owner, "channels.agents.add", { channelId: ch.channelId, agentId: agent, idempotencyKey: key() });
    await okAs(d, owner, "threads.set_mode", { threadId: ch.mainThreadId, mode: "auto", idempotencyKey: key() });
    const said = async (who: string, threadId: string): Promise<string> => JSON.stringify((await okAs(d, who, "chat.messages.list", { threadId })).messages);
    const pump = async (): Promise<void> => { clock.t += 1000; await d.hooks?.pump?.(); };

    await okAs(d, owner, "chat.post", { threadId: ch.mainThreadId, body: "Look at Henderson", mentions: [{ kind: "agent", id: agent }], idempotencyKey: key() });
    await waitFor(async () => { await pump(); return running && (await said(owner, running)).includes("I looked.") ? true : null; });
    assert.match(looked, /Henderson limit/, "the agent read the task while Olivia was alone in the channel");
    await okAs(d, owner, "channels.members.add", { channelId: ch.channelId, personIds: [noah], idempotencyKey: key() });
    await okAs(d, owner, "chat.post", { threadId: running, body: "Tell us the number", mentions: [{ kind: "agent", id: agent }], idempotencyKey: key() });
    await waitFor(async () => { await pump(); return said310 ? true : null; });
    await okAs(d, owner, "engine.stop", { threadId: running, idempotencyKey: key() });

    // the agent answers in the thread under the question, which everyone in the channel reads
    assert.notEqual(running, ch.mainThreadId);
    await waitFor(async () => { await pump(); return (await said(owner, running)).includes("cancelled") ? true : null; });
    for (const where of [running, ch.mainThreadId]) assert.ok(!(await said(noah, where)).includes("310k"), "Noah does not read the words");
    // Olivia still has them, in her own chat with the agent
    const chats = (await okAs(d, owner, "threads.list", { kind: ["chat"] })) as { threads?: Array<{ threadId: string; title?: string }> };
    const mine = (chats.threads ?? []).find((t) => t.title === "Private answers");
    assert.ok(mine, "a private chat was made for Olivia");
    assert.ok((await said(owner, mine.threadId)).includes("310k"), "Olivia has the words");
  } finally {
    await d.stop();
  }
});

// The cards an agent puts in a chat are its words too (examiner, 23 Dec 2026): a question, a plan and the card of a new task it made.
const results: string[] = [];
let elsewhere = "";
let reached = "";
const carding = (async () => {
  const waiting = new Map<string, (r: unknown) => void>();
  let release: () => void = () => {};
  let c = 0;
  return {
    warm: true,
    async *send(input: { threadId: string; trigger?: { body?: string } }) {
      const kase = input.threadId.startsWith("thr_") ? /CASE(\w+)/.exec(String(input.trigger?.body ?? ""))?.[1] : undefined; // not the chat's title being written
      if (kase) running = input.threadId;
      const use = async function* (name: string, args: unknown) {
        for (const [tool, a] of [["tool_search", { query: name.replaceAll("_", " ") }], [name, args]] as const) {
          const id = `k${++c}`;
          const got = new Promise((resolve) => waiting.set(id, resolve));
          results.push(`CALL ${tool}`);
          yield { type: "tool_call", id, name: tool, input: a };
          const r = await got;
          results.push(`${kase} ${tool} ${JSON.stringify(r).slice(0, tool === name && name !== "tasks_get" ? 300 : 40)}`);
        }
      };
      if (kase) {
        if (kase !== "later") yield* use("tasks_get", { taskId: task });
        if (kase === "later") {
          yield* use("chat_post", { threadId: elsewhere, body: "The number is 310k.", idempotencyKey: `card-post-${++c}` });
          yield* use("tasks_create", { title: "Offer 310k", assigned: { kind: "person", id: "usr_noah" }, idempotencyKey: `card-task-${++c}` });
        }
        if (kase === "question") yield* use("ask_question", { threadId: input.threadId, prompt: "The number is 310k, shall I send it?", mode: "single", options: [{ key: "a", label: "Send 310k now" }, { key: "b", label: "Leave it alone" }] });
        if (kase === "plan") yield* use("plan_propose", { threadId: input.threadId, title: "Offer 310k", steps: [{ text: "Write that 310k is the limit" }] });
        if (kase === "post") yield* use("chat_post", { threadId: elsewhere, body: "The number is 310k.", idempotencyKey: `card-post-${++c}` });
        if (kase === "task") yield* use("tasks_create", { title: "Offer 310k", idempotencyKey: `card-task-${++c}` });
        reached = kase;
        if (kase === "task") await new Promise<void>((r) => (release = r));
      } else yield { type: "text", text: "Fine." };
      yield { type: "done" };
    },
    sendToolResult(id: string, r: unknown) { waiting.get(id)?.(r); },
    inject() {},
    async cancel() { release(); },
    async close() {},
  };
}) as never;

test("a question, a plan and a new task card never show Noah what they may not open; alone in the chat the question is asked", async () => {
  const d = await boot(seededDir(), carding, undefined, { providerFetch, session } as never);
  try {
    await connect(d);
    const agent = (await okAs(d, owner, "agents.create", { name: "Team", role: "Helps", sharing: "everyone", idempotencyKey: key() })).agent.agentId as string;
    task = await closedTask(d);
    const pump = async (): Promise<void> => { clock.t += 1000; await d.hooks?.pump?.(); };
    const ran = async (kase: string, members: string[]): Promise<{ noah: string; olivia: string }> => {
      const ch = (await okAs(d, owner, "channels.create", { name: `c-${kase}-${members.length}`, visibility: "invite", memberIds: [], idempotencyKey: key() })).channel as { channelId: string; mainThreadId: string };
      await okAs(d, owner, "channels.agents.add", { channelId: ch.channelId, agentId: agent, idempotencyKey: key() });
      await okAs(d, owner, "threads.set_mode", { threadId: ch.mainThreadId, mode: "auto", idempotencyKey: key() });
      reached = "";
      running = "";
      // the agent opens nothing closed with somebody else there, so it reads the task before they come and goes on in the same thread
      let where = ch.mainThreadId;
      if (members.length > 0) {
        await okAs(d, owner, "chat.post", { threadId: where, body: "CASEread look", mentions: [{ kind: "agent", id: agent }], idempotencyKey: key() });
        await waitFor(async () => { await pump(); return reached === "read" ? true : null; });
        for (let i = 0; i < 20; i++) await pump();
        assert.match(results.findLast((r) => r.startsWith("read tasks_get")) ?? "", /"ok":true/, "the agent read the task");
        where = running;
        await okAs(d, owner, "channels.members.add", { channelId: ch.channelId, personIds: members, idempotencyKey: key() });
      }
      await okAs(d, owner, "chat.post", { threadId: where, body: `CASE${kase} look`, mentions: [{ kind: "agent", id: agent }], idempotencyKey: key() });
      await waitFor(async () => { await pump(); return reached === kase || (members.length === 0 && kase === "question" && JSON.stringify((await okAs(d, owner, "chat.messages.list", { threadId: running || ch.mainThreadId })).messages).includes("shall I send it")) ? true : null; }).catch((e) => { throw new Error(`${kase} ${members.length}: ${e.message}; ${results.join(" | ")}`); });
      const thread = running;
      if (kase === "task") await okAs(d, owner, "engine.stop", { threadId: thread, idempotencyKey: key() });
      for (let i = 0; i < 20; i++) await pump();
      const read = async (who: string): Promise<string> => {
        if (!members.includes(who) && who !== owner) return "";
        const places = [...new Set([thread, ch.mainThreadId])];
        return (await Promise.all(places.map(async (t) => JSON.stringify((await okAs(d, who, "chat.messages.list", { threadId: t })).messages)))).join("");
      };
      return { noah: await read(noah), olivia: await read(owner) };
    };
    for (const kase of ["question", "plan", "task"]) assert.ok(!(await ran(kase, [noah])).noah.includes("310k"), `the ${kase} card does not show Noah the words`);
    assert.ok(results.filter((r) => r.startsWith("question ask_question") || r.startsWith("plan plan_propose")).every((r) => r.includes("not open to everyone")), results.join("\n"));
    // a message of its own into another chat Noah reads
    const other = (await okAs(d, owner, "channels.create", { name: "other", visibility: "invite", memberIds: [noah], agentIds: [agent], idempotencyKey: key() })).channel as { mainThreadId: string };
    elsewhere = other.mainThreadId;
    await ran("post", []);
    assert.ok(!JSON.stringify((await okAs(d, noah, "chat.messages.list", { threadId: elsewhere })).messages).includes("310k"), "the agent's own message does not reach Noah");
    assert.match((await ran("question", [])).olivia, /shall I send it/, "with nobody else in the chat the question is asked");
  } finally {
    await d.stop();
  }
});

// The agent still has what it read in the chat it works from (guard, 23 Dec 2026): the next answer, a post and a task for somebody else rest on it too.
test("a turn later, the agent can not post what it read earlier where Noah reads it, nor put it in a task for Noah", async () => {
  const d = await boot(seededDir(), carding, undefined, { providerFetch, session } as never);
  try {
    await connect(d);
    const agent = (await okAs(d, owner, "agents.create", { name: "Team", role: "Helps", sharing: "everyone", idempotencyKey: key() })).agent.agentId as string;
    task = await closedTask(d);
    const pump = async (): Promise<void> => { clock.t += 1000; await d.hooks?.pump?.(); };
    const channel = async (name: string, members: string[]) => {
      const ch = (await okAs(d, owner, "channels.create", { name, visibility: "invite", memberIds: members, agentIds: [agent], idempotencyKey: key() })).channel as { mainThreadId: string };
      await okAs(d, owner, "threads.set_mode", { threadId: ch.mainThreadId, mode: "auto", idempotencyKey: key() });
      return ch.mainThreadId;
    };
    const mine = await channel("mine", []);
    elsewhere = await channel("later-other", [noah]);
    const ask = async (threadId: string, kase: string): Promise<void> => {
      reached = "";
      results.length = 0;
      await okAs(d, owner, "chat.post", { threadId, body: `CASE${kase} look`, mentions: [{ kind: "agent", id: agent }], idempotencyKey: key() });
      await waitFor(async () => { await pump(); return reached === kase ? true : null; }).catch((e) => { throw new Error(`${kase}: ${e.message}; ${results.join(" | ")}`); });
      for (let i = 0; i < 20; i++) await pump();
    };
    await ask(mine, "read");
    const chat = running;
    await ask(chat, "later");
    assert.equal(running, chat, "the same chat");
    assert.ok(!JSON.stringify((await okAs(d, noah, "chat.messages.list", { threadId: elsewhere })).messages).includes("310k"), "the post does not reach Noah");
    assert.ok(!JSON.stringify(await okAs(d, noah, "tasks.list", { scope: "mine" })).includes("310k"), "Noah gets no task with the words");
    assert.ok(results.filter((r) => r.startsWith("later chat_post") || r.startsWith("later tasks_create")).every((r) => r.includes("not open to everyone")), results.join("\n"));
  } finally {
    await d.stop();
  }
});
