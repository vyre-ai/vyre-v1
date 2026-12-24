// An admin who may post in an open channel, and does not manage it, turns a company Automation on: it posts there. A save by that admin keeps it working.
import assert from "node:assert/strict";
import test from "node:test";
import { bootReach } from "./support/reach-kit.ts";

test("a company automation turned on or changed by an admin who only may post in the channel does post there", { timeout: 200_000 }, async (t) => {
  const r = await bootReach();
  t.after(() => r.stop());
  type Any = any;
  const room = async (name: string): Promise<string> => (await r.must("owner", "channels.create", { name, visibility: "public", memberIds: [], agentIds: [] })).channel.mainThreadId;
  const [first, second] = [await room("first"), await room("second")];
  const steps = (threadId: string, text: string) => ({ triggers: [{ key: "manual" }], nodes: [{ id: "p", key: "post_message", input: { threadId, text } }] });
  const automationId = (await r.must("owner", "automations.create", { name: "hello", definition: steps(first, "One") })).automation.id;
  await r.must("owner", "automations.promote", { automationId, confirm: true });
  await r.must("owner", "access.share", { resource: { type: "automation", id: automationId }, subject: { kind: "person", id: "usr_noah" }, level: "edit" });
  const arrives = async (threadId: string, text: string) => {
    await r.must("usr_noah", "automations.run", { automationId });
    for (let i = 0; i < 200; i++) {
      await r.d.hooks?.pump?.();
      if ((await r.must("owner", "chat.messages.list", { threadId })).messages.some((m: Any) => m.body === text)) return;
      await new Promise((x) => setTimeout(x, 60));
    }
    assert.fail(`never posted: ${text}`);
  };
  await r.must("usr_noah", "automations.set_enabled", { automationId, enabled: true });
  await arrives(first, "One");
  await r.must("usr_noah", "automations.update", { automationId, definition: steps(second, "Two") });
  await arrives(second, "Two");
});
