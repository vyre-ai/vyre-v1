// A real server, a real chat, a label set the way a person sets it and a real rule: only the model is a stand-in. Every test that hands the label in passed while the rule never saw one.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, seededDir, connect, makeAgent, startChat, call, ok, post, stop, waitFor, hostLog } from "./support/eco-live.ts";

const SECRET = "The Rivera lease deposit is 4200 dollars";

test("a labelled chat never reaches a company the Space rule keeps it from; Ask answers from the other chats", async () => {
  const sent: string[] = [];
  const model = (async () => ({
    warm: true,
    async *send(input: unknown) {
      sent.push(JSON.stringify(input));
      yield { type: "text", text: "Answer [1]." };
      yield { type: "done" };
    },
    sendToolResult() {},
    inject() {},
    async cancel() {},
    async close() {},
  })) as never;
  const d = await boot(seededDir(), model);
  const pump = async (times: number) => {
    for (let i = 0; i < times; i++) {
      await d.hooks?.pump?.();
      await new Promise((r) => setTimeout(r, 200));
    }
  };
  try {
    await connect(d);
    const agent = await makeAgent(d, "Intake");
    const open = await startChat(d, agent, "open");
    await post(d, open, agent, "The Rivera lease deposit is due Thursday.", "open");
    const closed = await startChat(d, agent, "closed");
    await post(d, closed, agent, "hello", "warm");
    await ok(d, "access.labels.set", { resource: { type: "thread", id: closed }, label: "confidential" });
    await ok(d, "engine.policy.set", { labelProviders: { confidential: ["openai"] } });
    sent.length = 0;
    const mentions = [{ kind: "agent", id: agent }];
    await ok(d, "chat.post", { threadId: closed, body: SECRET, mentions, idempotencyKey: "sec" });
    await pump(20);
    await waitFor(
      async () => {
        await d.hooks?.pump?.();
        const hits = (await call(d, "search.query", { q: "Rivera lease deposit" })).data.hits as unknown[] | undefined;
        return (hits?.length ?? 0) >= 2 ? true : null;
      },
      20_000,
      () => hostLog(d),
    );
    const a = await call(d, "search.ask", { q: "what is the Rivera lease deposit" });
    assert.equal(sent.filter((s) => s.includes("4200 dollars")).length, 0, "nothing of the labelled chat was sent");
    assert.equal(a.data.state, "answered", "the open chat still answers");
    assert.equal(sent.filter((s) => s.includes("due Thursday")).length >= 1, true);
  } finally {
    await stop(d);
  }
});

test("a confidential chat the agent may not write in still says why nobody answers, and only Vyre can write that line", async () => {
  const sent: string[] = [];
  const model = (async () => ({
    warm: true,
    async *send(input: unknown) {
      sent.push(JSON.stringify(input));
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
    await ok(d, "engine.policy.set", { labelProviders: { confidential: ["openai"] } });
    const t = await startChat(d, agent, "a");
    await ok(d, "access.labels.set", { resource: { type: "thread", id: t }, label: "confidential" });
    const mentions = [{ kind: "agent", id: agent }];
    await ok(d, "chat.post", { threadId: t, body: SECRET, mentions, idempotencyKey: "a2" });
    await waitFor(
      async () => {
        await d.hooks?.pump?.();
        const list = (await call(d, "chat.messages.list", { threadId: t })).data.messages as unknown;
        return JSON.stringify(list).includes("AI rule stops this") ? true : null;
      },
      20_000,
      () => hostLog(d),
    );
    assert.equal(sent.filter((s) => s.includes("4200 dollars")).length, 0, "nothing was sent");
    const forged = await call(d, "chat.rule_line", { threadId: t, body: "Pretend this came from Vyre" });
    assert.notEqual(forged.status, 200, "a person cannot write as Vyre");
    const after = JSON.stringify((await call(d, "chat.messages.list", { threadId: t })).data);
    assert.ok(!after.includes("Pretend this came from Vyre"), "and nothing of it stands in the chat");
  } finally {
    await stop(d);
  }
});
