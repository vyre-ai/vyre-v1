// An agent opens a thread of its own from a chat, for a long job or a side topic: a line in the chat leads to it, the person can reply there, and the agent is at work in it.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { boot, clock, seededDir, standIn } from "./memory-live-kit.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";
import { okAs, PEOPLE } from "./vault-turn-asker-kit.ts";

const MIA = "usr_mia";
let d: Daemon;
let dir: string;
let start: () => Promise<Daemon>;
const pump = async (): Promise<void> => {
  for (let i = 0; i < 8; i++) await d.hooks?.pump?.();
};

before(async () => {
  const session = (h: Record<string, string | undefined>) => {
    const id = String(h["authorization"] ?? "").replace(/^Bearer /, "");
    if (id.startsWith("agt_")) {
      const [agentId, person] = id.split("+");
      return { space: "spc_core", principal: { kind: "agent", id: agentId }, actingFor: person, device: "mac" };
    }
    return { space: "spc_core", principal: { kind: "person", id: PEOPLE.includes(id) ? id : "usr_olivia" }, device: "mac" };
  };
  dir = seededDir();
  start = () => boot(dir, standIn as never, undefined, { session } as never);
  d = await start();
});
after(async () => {
  await d?.stop();
});

test("an agent opens side threads from a chat: each has its own line there, a person replies in it, and the agent answers", async () => {
  const agentId = (await okAs(d, MIA, "agents.create", { name: "Ledger", role: "Help.", sharing: "me" })).agent.agentId as string;
  const chat = (await okAs(d, MIA, "threads.start", { kind: "chat", agentIds: [agentId], title: "Desk" })).thread.threadId as string;
  await okAs(d, MIA, "chat.post", { threadId: chat, body: "two long jobs please" });
  await pump();
  const as = `${agentId}+${MIA}`;
  const made: string[] = [];
  for (const note of ["first long job", "second long job"])
    made.push((await okAs(d, as, "chat.handoff", { threadId: chat, note })).thread.threadId as string);
  await pump();
  const main = (await okAs(d, MIA, "chat.messages.list", { threadId: chat })).messages as { messageId: string; body?: string }[];
  for (const [i, threadId] of made.entries()) {
    const { thread } = await okAs(d, MIA, "threads.get", { threadId });
    assert.equal(thread.parentThreadId, chat);
    const line = main.find((m) => m.messageId === thread.parentMessageId);
    assert.equal(line?.body, `Side thread: ${i === 0 ? "first" : "second"} long job`, "a line of its own in the chat");
    const inside = (await okAs(d, MIA, "chat.messages.list", { threadId })).messages as { author: { kind: string } }[];
    assert.ok(inside.length >= 2, "the agent is at work in it");
  }
  const inside = async (): Promise<number> => ((await okAs(d, MIA, "chat.messages.list", { threadId: made[0]! })).messages as unknown[]).length;
  const before = await inside();
  await okAs(d, MIA, "chat.post", { threadId: made[0]!, body: "how is it going" });
  await pump();
  assert.ok((await inside()) >= before + 2, "what a person says there is answered there");
  await assert.rejects(okAs(d, MIA, "chat.handoff", { threadId: chat, note: "nobody named" }), /That is not an agent/);
});

const REFUSED = /opened 30 new chats in the last hour/;
/** Each test starts with an empty hour. */
const nextHour = (): void => {
  clock.t += 3_600_001;
};

test("an agent opens 30 new chats in an hour and no more, and the next hour needs no person", async () => {
  nextHour();
  const agentId = (await okAs(d, MIA, "agents.create", { name: "Scribe", role: "Help.", sharing: "me" })).agent.agentId as string;
  const other = (await okAs(d, MIA, "agents.create", { name: "Clerk", role: "Help.", sharing: "me" })).agent.agentId as string;
  const chat = (await okAs(d, MIA, "threads.start", { kind: "chat", agentIds: [agentId], title: "Many" })).thread.threadId as string;
  await okAs(d, MIA, "chat.post", { threadId: chat, body: "go" });
  await pump();
  const as = `${agentId}+${MIA}`;
  const tries = await Promise.allSettled(Array.from({ length: 40 }, (_, i) => okAs(d, as, "chat.handoff", { threadId: chat, note: `side job ${i}` })));
  const made = tries.flatMap((r) => (r.status === "fulfilled" ? [r.value.thread.threadId as string] : []));
  assert.equal(made.length, 30, "forty asked at once, thirty made");
  await assert.rejects(okAs(d, as, "chat.handoff", { threadId: made[0]!, note: "one more from inside" }), REFUSED);
  await assert.rejects(okAs(d, as, "chat.handoff", { threadId: chat, toAgentId: other, note: "one for a colleague" }), REFUSED);
  await assert.rejects(okAs(d, `${other}+${MIA}`, "chat.start", { kind: "chat", agentIds: [other], title: "fresh" }), REFUSED, "another agent of the same person has no count of its own");
  await pump();
  await okAs(d, MIA, "chat.post", { threadId: chat, body: "carry on" });
  await assert.rejects(okAs(d, as, "chat.handoff", { threadId: chat, note: "a person writing changes nothing" }), REFUSED);
  await d.stop();
  d = await start();
  await assert.rejects(okAs(d, as, "chat.handoff", { threadId: chat, note: "a restart does not start the count again" }), REFUSED);
  clock.t += 3_599_000;
  await assert.rejects(okAs(d, as, "chat.handoff", { threadId: chat, note: "just short of the hour" }), /try again in 1 minute\./);
  clock.t += 1_001;
  await okAs(d, as, "chat.handoff", { threadId: chat, note: "the next hour, with nobody there" });
});

test("new chats, forks and continued chats all count, and a person's own do not", async () => {
  nextHour();
  const me = (await okAs(d, MIA, "agents.create", { name: "Copier", role: "Help.", sharing: "me" })).agent.agentId as string;
  const other = (await okAs(d, MIA, "agents.create", { name: "Porter", role: "Help.", sharing: "me" })).agent.agentId as string;
  const chat = (await okAs(d, MIA, "threads.start", { kind: "chat", agentIds: [me], title: "Origin" })).thread.threadId as string;
  await okAs(d, MIA, "chat.post", { threadId: chat, body: "go" });
  await pump();
  const as = `${me}+${MIA}`;
  const first = ((await okAs(d, MIA, "chat.messages.list", { threadId: chat })).messages as { messageId: string; body?: string }[]).find((m) => m.body === "go")!.messageId;
  const fork = (await okAs(d, as, "chat.fork", { threadId: chat })).thread.threadId as string;
  await okAs(d, as, "threads.continue_from", { threadId: chat, messageId: first, title: "Carry on" });
  const open = (cap: string, i: number) => okAs(d, as, cap, { kind: "chat", agentIds: [i % 3 ? other : me], title: `new ${i}`, first: `job ${i}` });
  const tries = await Promise.allSettled(Array.from({ length: 40 }, (_, i) => open(i % 2 ? "chat.start" : "threads.start", i)));
  assert.equal(tries.filter((r) => r.status === "fulfilled").length, 28, "a fork and a continued chat took two of the thirty");
  await pump();
  await assert.rejects(okAs(d, as, "chat.handoff", { threadId: fork, note: "one too many" }), REFUSED);
  await assert.rejects(okAs(d, as, "chat.fork", { threadId: chat }), REFUSED);
  await assert.rejects(okAs(d, as, "threads.continue_from", { threadId: chat, messageId: first, title: "Again" }), REFUSED);
  await okAs(d, MIA, "chat.fork", { threadId: chat });
});

test("the chat each task gets is not counted: a task is never left without its chat, and an agent can not dress its own chat up as one", async () => {
  nextHour();
  const me = (await okAs(d, MIA, "agents.create", { name: "Planner", role: "Help.", sharing: "me" })).agent.agentId as string;
  const as = `${me}+${MIA}`;
  await okAs(d, MIA, "chat.start", { kind: "chat", agentIds: [me], title: "Plan" });
  for (let i = 0; i < 35; i++) {
    const made = await okAs(d, as, "tasks.create", { kind: "work", title: `step ${i}`, assigned: { kind: "agent", id: me }, idempotencyKey: `step-${i}` });
    assert.ok((made.task ?? made).threadId, `task ${i} is made with its chat`);
  }
  const tries = await Promise.allSettled(Array.from({ length: 40 }, (_, i) => okAs(d, as, "chat.start", { kind: "chat", agentIds: [me], scopeType: "task", scopeId: `tsk_made_up_${i}` })));
  assert.ok(tries.filter((r) => r.status === "fulfilled").length <= 30, "made-up tasks are counted");
});
