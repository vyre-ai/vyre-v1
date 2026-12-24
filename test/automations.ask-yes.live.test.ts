// A chat step set to "ask before sending": the owner's yes lets it post, and nobody can call the inner asking step to get something done with it.
import assert from "node:assert/strict";
import test from "node:test";
import { boot, call, connect, seededDir } from "./memory-live-kit.ts";

test("a yes to a chat step that asks first posts the message; the inner step stays refused to a direct call", { timeout: 200_000 }, async () => {
  const d = await boot(seededDir(), undefined, undefined, { now: () => Date.now() });
  let n = 0;
  type Made = { channel: { mainThreadId: string }; automation: { id: string } };
  const ok = async (cap: string, input: object): Promise<Made> => {
    const r = await call(d, cap, { idempotencyKey: `y${++n}`, ...input });
    if (r.status === 200) return r.data;
    const again = await call(d, cap, input);
    assert.equal(again.status, 200, `${cap} ${JSON.stringify(again.data).slice(0, 300)}`);
    return again.data;
  };
  const until = async <T>(what: string, read: () => Promise<T | undefined>): Promise<T> => {
    for (let i = 0; i < 200; i++) {
      await d.hooks?.pump?.();
      const v = await read();
      if (v !== undefined) return v;
      await new Promise((r) => setTimeout(r, 60));
    }
    throw new Error("never happened: " + what);
  };
  try {
    await connect(d);
    const channel = (await ok("channels.create", { name: "launch", visibility: "public", memberIds: ["usr_noah"], agentIds: [] })).channel;
    const threadId = channel.mainThreadId;
    const automationId = (await ok("automations.create", {
      name: "asking",
      definition: { triggers: [{ key: "manual" }], nodes: [{ id: "p", key: "post_message", input: { threadId, text: "Ship it" }, askBeforeSending: true }] },
    })).automation.id;
    await ok("automations.set_enabled", { automationId, enabled: true });
    const posted = async (): Promise<string[]> => (await call(d, "chat.messages.list", { threadId })).data.messages.map((m: { body?: string }) => m.body).filter(Boolean);

    const direct = await call(d, "automations.step_ask", { act: "post", threadId, text: "Ship it", idempotencyKey: "direct" });
    assert.equal(direct.status, 403, "a person's own call of the inner step");

    await ok("automations.run", { automationId });
    const hold = await until("the question", async () => (await call(d, "gate.holds.list", { states: ["held"] })).data.holds[0]);
    assert.deepEqual(await posted(), [], "nothing is posted before the yes");
    const yes = await call(d, "tasks.act", { taskId: (hold as { taskId: string }).taskId, action: "approve", idempotencyKey: "approve" });
    assert.equal(yes.status, 200, JSON.stringify(yes.data).slice(0, 300));
    await until("the message", async () => ((await posted()).includes("Ship it") ? true : undefined));
    assert.equal((await call(d, "gate.holds.list", { states: ["held"] })).data.holds.length, 0, "the question is gone");
  } finally {
    await d.stop();
  }
});
