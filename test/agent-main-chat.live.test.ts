// On a booted server: a person has one main chat with an agent. The chat they already had becomes it with its messages, everyone has their own, and a thread started from it stands beside it and reports back (2.0, one main chat with threads beside it).
import test from "node:test";
import assert from "node:assert/strict";
import { newAgent } from "./memory-live-kit.ts";
import { ok, okAs, world } from "./vault-turn-asker-kit.ts";

test("your chat with an agent becomes your one main chat with it, and a thread beside it reports back there", async () => {
  const w = await world();
  const d = w.d;
  try {
    const mira = await newAgent(d, "Mira");
    const start = async (key: string) => String((await ok(d, "chat.start", { kind: "chat", agentIds: [mira.id], idempotencyKey: key })).thread.threadId);
    const talked = await start("one");
    const { message } = await ok(d, "chat.post", { threadId: talked, body: "We need a contact form" });
    const empty = await start("two");
    const main = async () => String((await ok(d, "threads.main", { agentId: mira.id })).thread.threadId);
    assert.equal(await main(), talked, "the chat they talked in, not the empty newer one");
    assert.equal(await main(), talked, "and the same one again");
    const listed = async () => {
      const r = await ok(d, "chat.recent", { filter: "all" });
      return [...r.starred, ...r.today, ...r.yesterday, ...r.earlier] as Array<{ threadId: string; mainWith?: string; projectId?: string }>;
    };
    assert.deepEqual((await listed()).filter((c) => c.mainWith === mira.id).map((c) => c.threadId), [talked], "the list says which chat is the main one");
    const project = String((await ok(d, "projects.create", { title: "Website", type: "project" })).projectId);
    const about = String((await ok(d, "threads.start", { kind: "chat", agentIds: [mira.id], projectId: project, idempotencyKey: "three" })).thread.threadId);
    await ok(d, "chat.post", { threadId: about, body: "The first page" });
    assert.equal((await listed()).find((c) => c.threadId === about)?.projectId, project, "and which project a chat is about");
    assert.ok((await ok(d, "chat.messages.list", { threadId: talked })).messages.some((m: { body: string }) => m.body === "We need a contact form"), "nothing in it is lost");
    assert.equal((await ok(d, "threads.get", { threadId: empty })).thread.threadId, empty, "the other chat is still there");

    const messageId = String(message.id ?? message.messageId);
    const { thread } = await ok(d, "threads.continue_from", { threadId: talked, messageId, title: "Contact form" });
    const beside = async () => ((await ok(d, "threads.list_with_state", { parentThreadId: talked, state: "all" })).threads as Array<{ threadId: string }>).map((t) => t.threadId);
    assert.deepEqual(await beside(), [thread.threadId]);
    await ok(d, "threads.close", { threadId: thread.threadId });
    const said = (await ok(d, "chat.messages.list", { threadId: talked })).messages as Array<{ body: string }>;
    assert.ok(said.some((m) => m.body === "Contact form is done."), JSON.stringify(said.map((m) => m.body)));
    assert.equal(await main(), talked, "the thread did not take its place");

    await ok(d, "threads.close", { threadId: talked });
    assert.equal(await main(), talked, "closed, it is still the one");
    await ok(d, "chat.post", { threadId: await main(), body: "One more thing" });
    assert.equal((await ok(d, "threads.get", { threadId: talked })).thread.closedAt ?? null, null, "writing opened it again");

    const hers = await okAs(d, "usr_mia", "threads.main", { agentId: mira.id }).then((r) => String(r.thread.threadId), (e: unknown) => String(e));
    assert.notEqual(hers, talked, "nobody is handed someone else's chat");
    const missing = `thr_${[...talked.slice(4)].reverse().join("")}`; // looks like a real id: a made-up word is repeated back as a name
    const told = (threadId: string) =>
      okAs(d, "usr_mia", "chat.messages.list", { threadId }).then(() => "read it", (e: unknown) => String(e).replaceAll(threadId, "ID").replace(/"traceId":"[^"]*"/, ""));
    assert.match(await told(talked), /not_found/);
    assert.equal(await told(talked), await told(missing), "a chat that is not hers answers like one that does not exist");
  } finally {
    await w.stop();
  }
});
