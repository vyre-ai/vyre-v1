// A task seen in a channel and then closed to a member (handed to somebody's private agent). Catching up, the list of chats, the list of replies and reading further back must stop naming it.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, clock, connect, seededDir } from "./memory-live-kit.ts";
import { okAs, PEOPLE, providerFetch } from "./vault-turn-asker-kit.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";

const [noah, owner] = ["usr_noah", "usr_olivia"] as const;
const engine = (async () => ({ warm: true, async *send() { yield { type: "text", text: "Fine." }; yield { type: "done" }; }, sendToolResult() {}, inject() {}, async cancel() {}, async close() {} })) as never;
const session = (h: Record<string, string | undefined>) => {
  const id = String(h["authorization"] ?? "").replace(/^Bearer /, "");
  return { space: "spc_core", principal: { kind: "person", id: PEOPLE.includes(id) ? id : owner }, device: "mac" };
};
let n = 0;
const key = (): string => `ccl${++n}`;
const settle = async (d: Daemon): Promise<void> => {
  for (let k = 0; k < 8; k++) {
    clock.t += 1000;
    await d.hooks?.pump?.();
    await new Promise((r) => setTimeout(r, 50));
  }
};

/** What the server sends a person back about the chat, place by place, as raw text. */
const readBack = async (d: Daemon, who: string, chat: string): Promise<Record<string, string>> => ({
  "catching up": JSON.stringify((await okAs(d, who, "chat.catch_up", { threadId: chat })).tasks),
  "the list of chats": JSON.stringify(Object.values((await okAs(d, who, "chat.recent", {})) as Record<string, unknown>).flatMap((g) => (Array.isArray(g) ? g : [])).filter((r: { threadId?: string }) => r.threadId === chat)),
  "the list of replies": JSON.stringify((await okAs(d, who, "threads.list", { parentThreadId: chat })).threads),
  "reading further back": JSON.stringify((await okAs(d, who, "chat.history.page", { threadId: chat, before: 1000, limit: 100 })).messages.filter((m: { kind: string }) => m.kind === "system")),
});

test("a member is not sent the name of a task that was closed to them", { timeout: 300_000 }, async () => {
  const d = await boot(seededDir(), engine, undefined, { providerFetch, session } as never);
  try {
    await connect(d);
    const diary = (await okAs(d, owner, "agents.create", { name: "Diary", role: "Helps", sharing: "me", idempotencyKey: key() })).agent.agentId as string;
    const hall = (await okAs(d, owner, "channels.create", { name: "team-talk", visibility: "public" })).channel;
    await okAs(d, owner, "channels.members.add", { channelId: hall.channelId, personIds: [noah] });
    const chat = hall.mainThreadId as string;
    const say = async (threadId: string, body: string): Promise<string> => (await okAs(d, owner, "chat.post", { threadId, body, idempotencyKey: key() })).message.messageId as string;
    const make = async (threadId: string, messageId: string, title: string): Promise<string> => {
      const made = await okAs(d, owner, "chat.make_task", { threadId, messageId, title, idempotencyKey: key() });
      await settle(d);
      return made.taskId as string;
    };
    const first = await say(chat, "please look at this");
    const reply = (await okAs(d, owner, "chat.thread", { threadId: chat, messageId: first, idempotencyKey: key() })).thread.threadId as string;
    const inReply = await make(reply, await say(reply, "and this too"), "Quollareply");
    const inMain = await make(chat, first, "Quollamain");

    const before = await readBack(d, noah, chat);
    assert.deepEqual(Object.keys(before).filter((where) => !/Quolla/.test(before[where]!)), [], "while it is open, every place names it");

    for (const taskId of [inReply, inMain]) await okAs(d, owner, "tasks.assign", { taskId, slot: "assigned", to: { kind: "agent", id: diary }, idempotencyKey: key() });
    await settle(d);
    const after = await readBack(d, noah, chat);
    assert.deepEqual(Object.keys(after).filter((where) => /Quolla/.test(after[where]!)), [], "the places that still name a closed task");
  } finally {
    await d.stop();
  }
});
