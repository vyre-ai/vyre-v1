// An agent opens a thread of its own from a chat, for a long job or a side topic: a line in the chat leads to it, the person can reply there, and the agent is at work in it.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { boot, seededDir, standIn } from "./memory-live-kit.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";
import { okAs, PEOPLE } from "./vault-turn-asker-kit.ts";

const MIA = "usr_mia";
let d: Daemon;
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
  d = await boot(seededDir(), standIn as never, undefined, { session } as never);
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
