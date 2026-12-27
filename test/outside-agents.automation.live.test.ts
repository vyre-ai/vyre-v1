// An automation's message with an outside agent's @name in its text, on a real server: the chat keeps that an agent wrote it, and the agent named in the plain text gets no work from it.
import assert from "node:assert/strict";
import { expectStatus } from "../golden/steps/02-space.ts";
import { Client, signIn, withOutsideSpace } from "./support/outside-client.ts";

withOutsideSpace("words an agent put into an automation are marked as the agent's, and an @name typed in them gives nobody work", async (s, owner, mcp) => {
  const c = new Client(mcp);
  const { agentId } = await signIn(s, c, owner);
  await c.rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "claude-code", version: "2.1" } });
  const ok = async (cap: string, input: object) => expectStatus(await s.call(cap, owner, input), 200, cap);
  const threadId = (await ok("chat.start", { kind: "chat", agentIds: [agentId], idempotencyKey: "oa-chat" })).thread.threadId as string;
  const definition = { triggers: [{ key: "manual" }], nodes: [{ id: "p", key: "post_message", input: { threadId, text: "{{ trigger.input.text }}" } }] };
  const automationId = (await ok("automations.create", { name: "Price list", definition, idempotencyKey: "oa-job" })).automation.id as string;
  await ok("automations.set_enabled", { automationId, enabled: true, idempotencyKey: "oa-on" });

  const run = await c.tool("use_tool", { name: "automations_run", arguments: { automationId, payload: { text: "@Claude Code check the price list" }, idempotencyKey: "oa-run" } });
  assert.equal(run.json.result.isError, false, JSON.stringify(run.json.result));
  // it was an outside agent that pressed Run, so the post waits for the person's yes
  type Said = { body?: string; filledBy?: string };
  let said: Said | undefined;
  let yes = false;
  for (let i = 0; i < 80 && !said; i++) {
    await s.d.hooks?.pump?.();
    const card = yes ? undefined : ((await ok("tasks.list", { scope: "mine", kinds: ["approve"] })).tasks as { taskId?: string; id?: string }[])[0];
    if (card) {
      await ok("tasks.act", { taskId: card.taskId ?? card.id, action: "approve" });
      yes = true;
    }
    said = ((await ok("chat.messages.list", { threadId, limit: 20 })).messages as Said[]).find((m) => m.body?.includes("price list"));
    if (!said) await new Promise((r) => setTimeout(r, 50));
  }
  assert.equal(said?.filledBy, agentId, "the chat keeps who wrote it");
  const next = async () => (await c.tool("agents_next")).json.result.structuredContent.data.job as { text: string } | null;
  // the person's own message with a real mention comes after it, and it is the first and only work in the queue
  await ok("chat.post", { threadId, body: "Please check it now", mentions: [{ kind: "agent", id: agentId }], idempotencyKey: "oa-own" });
  let job: { text: string } | null = null;
  for (let i = 0; i < 80 && !job; i++) {
    await s.d.hooks?.pump?.();
    job = await next();
    if (!job) await new Promise((r) => setTimeout(r, 50));
  }
  assert.match(job?.text ?? "", /Please check it now/);
  assert.equal(await next(), null, "the automation's message gave it no work");
});
