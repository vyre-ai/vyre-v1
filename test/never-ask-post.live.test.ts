// Never ask on a real server, through an automation (design part 28): what an agent fills in for a chat step goes out as its own message would, and in Auto it waits for a person.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, call, connect, newAgent, onOrder, seededDir, waitFor } from "./memory-live-kit.ts";

test("an agent starts an automation and fills in the words of its chat step: Never ask lets it go, Auto and a step set to ask wait", { timeout: 240_000 }, async () => {
  const d = await boot(seededDir(), undefined, undefined, { now: () => Date.now() });
  try {
    await connect(d);
    const ok = async (cap: string, input: object): Promise<any> => { // standard-ok: answers of many calls, read loosely as a client would
      const r = await call(d, cap, input);
      assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data).slice(0, 500)}`);
      return r.data;
    };
    const agent = await newAgent(d, "Starter");
    const group = (await ok("channels.create", { name: "launch", visibility: "public", memberIds: ["usr_noah"], agentIds: [], idempotencyKey: "np-group" })).channel;
    const automation = async (name: string, more: object = {}): Promise<string> => {
      const nodes = [{ id: "p", key: "post_message", input: { threadId: group.mainThreadId, text: "{{ trigger.input.text }}" }, ...more }];
      const id = (await ok("automations.create", { name, definition: { triggers: [{ key: "manual" }], nodes }, idempotencyKey: `np-${name}` })).automation.id as string;
      await ok("automations.set_enabled", { automationId: id, enabled: true, idempotencyKey: `np-${name}-on` });
      return id;
    };
    const open = await automation("open");
    const asking = await automation("asking", { askBeforeSending: true });
    const threadId = (await ok("chat.start", { kind: "chat", agentIds: [agent.id], idempotencyKey: "np-start" })).thread.threadId as string;

    const posted = async (): Promise<string[]> =>
      ((await ok("chat.messages.list", { threadId: group.mainThreadId })).messages as { body?: string }[]).map((m) => m.body ?? "");
    const held = async (): Promise<number> => ((await ok("gate.holds.list", { states: ["held"] })).holds as { capName: string }[]).filter((h) => h.capName === "automations.step_ask").length;
    /** The agent starts it with these words; answers whether they were posted or wait for a yes. */
    const start = async (automationId: string, text: string): Promise<"posted" | "waits"> => {
      const before = await held();
      const says = `Start it: ${text}`;
      onOrder.set(says, `TOOL automations_run ${JSON.stringify({ automationId, payload: { text }, idempotencyKey: `np-run-${text}` })}`);
      await ok("chat.post", { threadId, body: says, mentions: [{ kind: "agent", id: agent.id }], idempotencyKey: `np-say-${text}` });
      return waitFor(async () => {
        await d.hooks?.pump?.();
        return (await posted()).includes(text) ? "posted" : (await held()) > before ? "waits" : null;
      });
    };

    await ok("threads.set_mode", { threadId, mode: "never" });
    assert.equal(await start(open, "one"), "posted", "Never ask");
    const rows = (await ok("chat.messages.list", { threadId: group.mainThreadId })).messages as { body?: string; author: unknown; filledBy?: string }[];
    const one = rows.find((m) => m.body === "one")!;
    assert.deepEqual([one.author, one.filledBy], [{ kind: "person", id: "usr_olivia" }, agent.id], "the message names the person and the agent");
    const log = (await ok("audit.list", { action: "chat.post", target: { kind: "agent", id: agent.id } })).rows as { actor: { kind: string; id: string } }[];
    assert.deepEqual(log.map((r) => r.actor), [{ kind: "person", id: "usr_olivia" }], "the activity log finds that one message by the agent, in the person's name");
    assert.equal(await start(asking, "two"), "waits", "the step itself says ask");
    await ok("threads.set_mode", { threadId, mode: "auto" });
    assert.equal(await start(open, "three"), "waits", "Auto");
  } finally {
    onOrder.clear();
    await d.stop();
  }
});
