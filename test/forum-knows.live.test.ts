// A real server, a real chat: only the model is a stand-in. An agent gets the Forum posts that match the message before it answers, and never one the chat's readers may not see.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, seededDir, connect, makeAgent, startChat, ok, post, stop } from "./support/eco-live.ts";

test("an agent is given what the team knows with the message, and no private post", async () => {
  const sent: string[] = [];
  const model = (async () => ({
    warm: true,
    async *send(input: unknown) {
      sent.push(JSON.stringify(input));
      yield { type: "text", text: "Done." };
      yield { type: "done" };
    },
    sendToolResult() {},
    inject() {},
    async cancel() {},
    async close() {},
  })) as never;
  const d = await boot(seededDir(), model);
  try {
    await connect(d);
    const agent = await makeAgent(d, "Intake");
    await ok(d, "forum.post", { idempotencyKey: "a", place: "everyone", body: "The Rivera lease export fails on commas. Quote the tenant field." });
    await ok(d, "forum.post", { idempotencyKey: "b", place: "me", body: "Private: the Rivera lease export password hint is blue heron." });
    const chat = await startChat(d, agent, "open");
    sent.length = 0;
    await post(d, chat, agent, "Please run the Rivera lease export today", "go");
    const turn = sent.find((s) => s.includes("run the Rivera lease export")) ?? "";
    assert.match(turn, /Quote the tenant field/, "the matching post is on the turn");
    assert.equal(sent.some((s) => s.includes("blue heron")), false, "a post only for one person never goes into an agent's chat");
  } finally {
    await stop(d);
  }
});
