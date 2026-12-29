// A real server, only the model is a stand-in. An agent that worked in a project is asked to the project's Forum when something new is posted there, and not when nothing is.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, seededDir, connect, makeAgent, ok, post, stop } from "./support/eco-live.ts";
import { NOTE } from "../modules/engine/quiet-join.ts";

test("a quiet agent is asked to read new posts of its project, once, in a Forum chat of that project", async () => {
  const sent: string[] = [];
  const answers: Array<{ ok: boolean; content: unknown }> = [];
  let reply: { postId: string } | undefined;
  const waiting = new Map<string, (r: { ok: boolean; content: unknown }) => void>();
  const model = (async () => ({
    warm: true,
    async *send(input: unknown) {
      sent.push(JSON.stringify(input));
      // asked to the Forum, the stand-in answers the post the way an agent does, with the Forum's own tool
      if (reply && JSON.stringify(input).includes(NOTE.slice(0, 60))) {
        const done = new Promise<{ ok: boolean; content: unknown }>((r) => waiting.set("c1", r));
        yield { type: "tool_call", id: "c1", name: "forum_reply", input: { postId: reply.postId, body: "I have their new number.", idempotencyKey: "r1" } };
        answers.push(await done);
      }
      yield { type: "text", text: "Done." };
      yield { type: "usage", inputTokens: 300_000, outputTokens: 100 };
      yield { type: "done" };
    },
    sendToolResult(id: string, r: { ok: boolean; content: unknown }) {
      waiting.get(id)?.(r);
    },
    inject() {},
    async cancel() {},
    async close() {},
  })) as never;
  const d = await boot(seededDir(), model);
  const asked = (): number => sent.filter((s) => s.includes(NOTE.slice(0, 60))).length;
  const run = async (): Promise<void> => {
    await d.hooks!.runPeriodic("engine.quiet_join");
    await d.hooks?.pump?.();
  };
  // a turn starts in its own time: a count of pumps is over before it on a fast machine
  const until = async (seen: () => boolean): Promise<void> => {
    for (const end = Date.now() + 30_000; !seen() && Date.now() < end; await new Promise((r) => setTimeout(r, 20))) await d.hooks?.pump?.();
  };
  try {
    await connect(d);
    const agent = await makeAgent(d, "Intake");
    const project = (await ok(d, "projects.create", { type: "project", title: "Roof", idempotencyKey: "roof" })).projectId as string;
    const chat = (await ok(d, "threads.start", { kind: "chat", agentIds: [agent], projectId: project, idempotencyKey: "work" })).thread.threadId as string;
    await post(d, chat, agent, "Plan the roof work", "go");
    await run();
    assert.equal(asked(), 0, "nothing is new, so nothing is spent");
    reply = (await ok(d, "forum.post", { idempotencyKey: "p", place: "project", projectId: project, body: "The scaffold firm changed their number." })).post as { postId: string };
    await d.hooks?.pump?.(); // the post's event reaches the engine
    await run();
    await until(() => asked() > 0);
    assert.equal(asked(), 1);
    await until(() => answers.length > 0);
    assert.equal(answers[0]?.ok, true, JSON.stringify(answers[0]?.content));
    assert.match(JSON.stringify(await ok(d, "forum.get", { postId: reply.postId })), /I have their new number\./, "what the agent said stands on the Forum");
    assert.doesNotMatch(JSON.stringify(await ok(d, "threads.list", {})), /"Forum"/);
    const recent = JSON.stringify(await ok(d, "chat.recent", {}));
    assert.match(recent, new RegExp(chat), "the chat the person started is in their list");
    assert.doesNotMatch(recent, /"Forum"/, "the agent's look at the Forum leaves no chat, read or unread, in the person's list");
    assert.doesNotMatch(JSON.stringify(await ok(d, "search.query", { q: "I have their new number" })), /"kind":"chat"/, "search does not offer a chat that no list shows");
    await run();
    assert.equal(asked(), 1, "not again within the hour");
  } finally {
    await stop(d);
  }
});
