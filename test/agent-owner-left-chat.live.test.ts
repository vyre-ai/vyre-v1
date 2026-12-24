// Somebody who could only use a colleague's agent writes to it after that colleague left: the chat says why no answer comes, in words, and no model is asked.
import test from "node:test";
import assert from "node:assert/strict";
import { hostLog, waitFor } from "./memory-live-kit.ts";
import { okAs, world } from "./vault-turn-asker-kit.ts";
import { wordsFor } from "../apps/app/src/places/chats/conversation/status.ts";

process.env["VYRE_DEV_LICENSE"] = "1"; // leaving writes a task, and a task needs a licensed Space

test("an agent whose person left says so in the chat of who could only use it; one paused by hand keeps its own words", async () => {
  const { d, stop } = await world();
  try {
    const make = async (who: string, name: string) => {
      const a = (await okAs(d, who, "agents.create", { name, sharing: "me" })).agent;
      await okAs(d, who, "access.share", {
        resource: { type: "agent", id: a.agentId },
        subject: { kind: "person", id: "usr_noah" },
        level: "use",
      });
      return String(a.agentId);
    };
    const left = await make("usr_mia", "LeftBehind");
    const resting = await make("usr_sana", "RestingDesk");
    const chat = async (agentId: string) =>
      String((await okAs(d, "usr_noah", "chat.start", { kind: "chat", agentIds: [agentId] })).thread.threadId);
    const [withLeft, withResting] = [await chat(left), await chat(resting)];
    await okAs(d, "usr_mia", "spaces.leave", { confirm: true });
    await okAs(d, "usr_sana", "agents.pause", { agentId: resting, reason: "On holiday" });
    await d.hooks?.pump?.();

    const why = async (threadId: string, agentId: string): Promise<string> => {
      await okAs(d, "usr_noah", "chat.post", {
        threadId,
        body: "Are you there?",
        mentions: [{ kind: "agent", id: agentId }],
      });
      return waitFor(
        async () => {
          const { turns } = await okAs(d, "usr_noah", "engine.turns.list", { threadId });
          return (turns as { error?: { code?: string } }[]).find((t) => t.error?.code)?.error?.code ?? null;
        },
        20_000,
        () => hostLog(d),
      );
    };
    assert.equal(
      wordsFor(await why(withLeft, left)).message,
      "This agent is paused, the person it belonged to has left.",
    );
    assert.equal(wordsFor(await why(withResting, resting)).message, "This agent is paused, so it did not answer.");
  } finally {
    await stop();
  }
});
