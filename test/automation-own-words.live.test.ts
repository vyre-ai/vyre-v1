// Words an agent put into an automation, posted in its person's name, on a real server: the agent does not answer them as if the person had spoken, and when the person asks later it reads them as an automation's.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, call, connect, newAgent, onOrder, seededDir, waitFor } from "./memory-live-kit.ts";

test("an automation posts an agent's words into the chat with that agent: no answer, and the next question reads them as an automation's, also after an edit", { timeout: 110_000 }, async () => {
  const d = await boot(seededDir(), undefined, undefined, { now: () => Date.now() });
  try {
    await connect(d);
    const ok = async (cap: string, input: object): Promise<any> => { // standard-ok: answers of many calls, read loosely as a client would
      const r = await call(d, cap, input);
      assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data).slice(0, 500)}`);
      return r.data;
    };
    const agent = await newAgent(d, "Reporter");
    const chat = async (k: string): Promise<string> => (await ok("chat.start", { kind: "chat", agentIds: [agent.id], idempotencyKey: `ow-${k}` })).thread.threadId;
    const report = await chat("report");
    const orders = await chat("orders");
    const id = (await ok("automations.create", { name: "Price list", definition: { triggers: [{ key: "manual" }], nodes: [{ id: "p", key: "post_message", input: { threadId: report, text: "{{ trigger.input.text }}" } }] }, idempotencyKey: "ow-job" })).automation.id as string;
    await ok("automations.set_enabled", { automationId: id, enabled: true, idempotencyKey: "ow-on" });
    await ok("threads.set_mode", { threadId: orders, mode: "never" });
    type Said = { messageId: string; body?: string; author: { kind: string; id: string }; filledBy?: string };
    const said = async (): Promise<Said[]> => (await d.hooks?.pump?.(), (await ok("chat.messages.list", { threadId: report })).messages as Said[]);
    const answers = async (): Promise<Said[]> => (await said()).filter((m) => m.author.kind === "agent" && (m.body ?? "") !== "");

    onOrder.set("Send the report", `TOOL automations_run ${JSON.stringify({ automationId: id, payload: { text: "PRICES has 3 lines." }, idempotencyKey: "ow-run" })}`);
    await ok("chat.post", { threadId: orders, body: "Send the report", idempotencyKey: "ow-send" });
    const line = await waitFor(async () => (await said()).find((m) => m.body === "PRICES has 3 lines.") ?? null);
    assert.deepEqual([line.author.id, line.filledBy], ["usr_olivia", agent.id]);

    // nobody has spoken in this chat yet, so the edit can only be read as the one who made it
    await ok("chat.edit", { threadId: report, messageId: line.messageId, body: "PRICES has 4 lines.", idempotencyKey: "ow-edit" });
    await said();
    await ok("chat.post", { threadId: report, body: "What did the report say?", idempotencyKey: "ow-ask" });
    const answer = (await waitFor(async () => (await answers())[0] ?? null)).body!;
    assert.match(answer, /An automation[^\n]*PRICES has 4 lines\./, answer);
    assert.doesNotMatch(answer, /PRICES has 3 lines/);
    const all = await said();
    const at = (t: string): number => all.findIndex((m) => (m.body ?? "").startsWith(t));
    assert.equal((await answers()).length, 1, "one answer: to the question, none to the automation");
    assert.ok(at("PRICES") >= 0);
  } finally {
    onOrder.clear();
    await d.stop();
  }
});
