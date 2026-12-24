// Somebody's own agent in a chat with others: it takes their turns there while its person is in the chat, and no longer once its person has gone or has paused it.
import test from "node:test";
import assert from "node:assert/strict";
import { looks, okAs, PEOPLE, providerFetch } from "./vault-turn-asker-kit.ts";
import { boot, connect, seededDir } from "./memory-live-kit.ts";

test("a person's own agent answers the others in a chat only while its person is there", async () => {
  const session = (h: Record<string, string | undefined>) => {
    const id = String(h["authorization"] ?? "").replace(/^Bearer /, "");
    return { space: "spc_core", principal: { kind: "person", id: PEOPLE.includes(id) ? id : "usr_olivia" }, device: "mac" };
  };
  const d = await boot(seededDir(), looks as never, undefined, { providerFetch, session } as never);
  const pumping = setInterval(() => void d.hooks?.pump?.(), 100);
  /** How the agent answered last in this chat, as its reader sees it: "answered", or the code of the line that says why not. `n`: how many of its lines there must be. */
  const answer = async (threadId: string, who: string, n: number): Promise<string> => {
    type Line = { author: { kind: string }; body: string; blocks: { type: string; data?: { state?: string; code?: string } }[] };
    for (const end = Date.now() + 30_000; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) {
      const lines = ((await okAs(d, who, "chat.messages.list", { threadId })).messages as Line[]).filter((m) => m.author.kind === "agent");
      const last = lines[n - 1];
      const failed = last?.blocks.find((b) => b.type === "turn_status" && b.data?.state === "failed");
      if (failed) return failed.data?.code ?? "failed";
      if (last && last.body !== "") return "answered";
    }
    return "nothing";
  };
  try {
    await connect(d);
    const agentId = (await okAs(d, "usr_olivia", "agents.create", { name: "Diary", role: "Helps", sharing: "me" })).agent.agentId as string;
    const threadId = (await okAs(d, "usr_olivia", "chat.start", { kind: "chat", agentIds: [agentId] })).thread.threadId as string;
    await okAs(d, "usr_olivia", "chat.post", { threadId, body: "Hello" });
    assert.equal(await answer(threadId, "usr_olivia", 1), "answered");
    await okAs(d, "usr_olivia", "threads.members.add", { threadId, personId: "usr_noah" });
    const noahAsks = async (count: number): Promise<string> => {
      await okAs(d, "usr_noah", "chat.post", { threadId, body: "Can you help me?", mentions: [{ kind: "agent", id: agentId }] });
      return answer(threadId, "usr_noah", count);
    };
    // Noah connected no AI account, so a turn that was let in ends on that, never on the agent
    assert.equal(await noahAsks(2), "account_unavailable", "the turn is let in");
    await okAs(d, "usr_olivia", "agents.pause", { agentId });
    assert.equal(await noahAsks(3), "agent_paused", "a paused one takes no turn from anybody");
    await okAs(d, "usr_olivia", "agents.resume", { agentId });
    await okAs(d, "usr_olivia", "threads.members.remove", { threadId, personId: "usr_olivia" });
    assert.equal(await noahAsks(4), "agent_gone", "its person has left the chat");
  } finally {
    clearInterval(pumping);
    await d.stop();
  }
});
