// An agent whose AI sign-in ran out shows in Needs you: one card however many messages fail, gone once it answers again.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { boot, call, connect, makeAgent, seededDir, waitFor } from "./support/live.ts";
import { scriptedProvider } from "../agent/src/turn-engine/scripted-session.ts";

type Json = any;

test("a sign-in that ran out puts one card in Needs you, and an answer takes it away", { timeout: 200_000 }, async () => {
  let out = true;
  const good = scriptedProvider({ script: [{ type: "text", text: "Done." }, { type: "done" }] });
  const bad = scriptedProvider({ script: [{ type: "error", code: "provider.auth_failed", message: "no" } as never] });
  const dir = seededDir();
  const d = await boot(dir, (o) => (out ? bad : good).openSession(o));
  let n = 0;
  const ok = async (c: string, i: Json = {}): Promise<Json> => {
    const r = await call(d, c, { ...i, idempotencyKey: `stuck-${n++}` });
    assert.equal(r.status, 200, `${c}: ${JSON.stringify(r.data)}`);
    return r.data;
  };
  try {
    await connect(d);
    const agentId = await makeAgent(d, "Mila");
    const threadId = (await ok("chat.start", { kind: "chat", agentIds: [agentId] })).thread.threadId;
    const cards = async (): Promise<Json[]> =>
      (await ok("tasks.needs_you")).items.map((x: Json) => x.task ?? x).filter((t: Json) => t.title === "Mila is stuck");
    const say = async (body: string): Promise<void> => {
      const turns = async (): Promise<number> => (await ok("engine.turns.list", { threadId })).turns.filter((t: Json) => t.state !== "running" && t.state !== "queued").length;
      const before = await turns();
      await ok("chat.post", { threadId, body, mentions: [{ kind: "agent", id: agentId }] });
      await waitFor(async () => { await d.hooks?.pump?.(); return (await turns()) > before ? true : null; });
      for (let i = 0; i < 8; i++) await d.hooks?.pump?.();
    };
    await say("Hello");
    assert.equal((await cards()).length, 1);
    assert.equal((await cards())[0].summary, "Your AI account needs you to sign in again.");
    await say("Still there?");
    assert.equal((await cards()).length, 1, "one card for the agent, not one for each message");
    out = false;
    // the person signs in again, as the card asks
    const folderId = (await ok("vault.folders.create", { name: "Again", scope: "mine" })).folder.id;
    const { flowId } = await ok("providers.subscription_start", { providerKey: "claude-code" });
    await ok("vault.item.put", { folderId, name: "Olivia_Claude", kind: "ai_subscription", fields: [{ key: "setup_token", value: "sk-ant-oat01-fixture-again", secret: true }] }); // secret-scan: fake
    await ok("providers.subscription_complete", { flowId });
    await say("And now?");
    assert.equal((await cards()).length, 0, "it answered, so the card is gone");
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/** A model whose sign-in has run out, slow enough that two chats fail at the same moment. */
const signedOut = async (): Promise<Json> => ({
  warm: true,
  async *send() {
    await new Promise((r) => setTimeout(r, 800));
    yield { type: "error", code: "provider.auth_failed", message: "no" };
  },
  sendToolResult() {},
  inject() {},
  async cancel() {},
  async close() {},
});

test("two chats failing at once make one card, and a deleted card does not stop the next one", { timeout: 200_000 }, async () => {
  const dir = seededDir();
  const d = await boot(dir, signedOut);
  let n = 0;
  const ok = async (c: string, i: Json = {}): Promise<Json> => {
    const r = await call(d, c, { ...i, idempotencyKey: `both-${n++}` });
    assert.equal(r.status, 200, `${c}: ${JSON.stringify(r.data)}`);
    return r.data;
  };
  try {
    await connect(d);
    const agentId = await makeAgent(d, "Mila");
    const chat = async (): Promise<string> => (await ok("chat.start", { kind: "chat", agentIds: [agentId] })).thread.threadId;
    const [first, second] = [await chat(), await chat()];
    const failed = async (threadId: string): Promise<number> => (await ok("engine.turns.list", { threadId })).turns.filter((t: Json) => t.state === "failed").length;
    const say = (threadId: string): Promise<Json> => ok("chat.post", { threadId, body: "Hello", mentions: [{ kind: "agent", id: agentId }] });
    const settle = async (threadId: string, count: number): Promise<void> => {
      await waitFor(async () => { await d.hooks?.pump?.(); return (await failed(threadId)) >= count ? true : null; });
      for (let i = 0; i < 15; i++) { await d.hooks?.pump?.(); await new Promise((r) => setTimeout(r, 40)); }
    };
    const cards = async (): Promise<Json[]> =>
      (await ok("tasks.needs_you")).items.map((x: Json) => x.task ?? x).filter((t: Json) => t.title === "Mila is stuck");
    await Promise.all([say(first), say(second)]);
    await settle(first, 1);
    await settle(second, 1);
    assert.equal((await cards()).length, 1, "one card for two chats");

    await ok("tasks.delete", { taskId: (await cards())[0].id });
    const folderId = (await ok("vault.folders.create", { name: "Again", scope: "mine" })).folder.id;
    const { flowId } = await ok("providers.subscription_start", { providerKey: "claude-code" });
    await ok("vault.item.put", { folderId, name: "Olivia_Claude", kind: "ai_subscription", fields: [{ key: "setup_token", value: "sk-ant-oat01-fixture-again", secret: true }] }); // secret-scan: fake
    await ok("providers.subscription_complete", { flowId });
    await say(first);
    await settle(first, 2);
    assert.equal((await cards()).length, 1, "a new card after the old one was deleted");
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
