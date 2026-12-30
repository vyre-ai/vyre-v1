// A thread started with New thread (not from a message of the main chat) is one the main chat knows too: what was said there, and a question that waits there. A booted server, with a stand-in for the AI.
import test from "node:test";
import assert from "node:assert/strict";
import { ASKS, home } from "./support/home-job.ts";
import { waitFor } from "./support/eco-live.ts";

test("the main chat is told of a thread started with New thread, and shows its question", async () => {
  const h = await home();
  try {
    await h.type("Hello there, Juno");
    await h.quiet();
    const agentId = (await h.did("threads.get", { threadId: h.main })).thread.agents[0].agentId as string;
    const id = (await h.did("threads.start", { kind: "chat", agentIds: [agentId], idempotencyKey: "new-thread-1" })).thread.threadId as string;
    assert.notEqual(id, h.main);
    await h.did("chat.post", { threadId: id, body: "Message Noah: the office colour is teal", idempotencyKey: "nt-1" });
    await waitFor(async () => ((await h.lines(id)).some((m) => (m.body ?? "").includes("Finished.")) ? true : null), 30_000);

    const ask = async (body: string): Promise<string> => {
      h.read.delete(h.main);
      await h.type(body);
      await h.lines(h.main);
      await h.quiet();
      return h.read.get(h.main) ?? "";
    };
    const told = await ask("What did the new thread say?");
    assert.ok(told.includes(id), "the thread is named");
    assert.match(told, /Last said there: [^\n]*Finished\./);

    await h.did("chat.post", { threadId: id, body: `Message Noah: ${ASKS}`, idempotencyKey: "nt-2" });
    type Block = { type: string; data?: { threadId?: string } };
    await waitFor(async () => ((await h.lines(id)).some((m) => (m as { blocks?: Block[] }).blocks?.some((b) => b.type === "question")) ? true : null), 30_000);
    await waitFor(async () => {
      const main = (await h.lines(h.main)) as { blocks?: Block[] }[];
      return main.some((m) => m.blocks?.some((b) => b.type === "from_thread" && b.data?.threadId === id)) ? true : null;
    }, 30_000);
  } finally {
    await h.d.stop();
  }
});
