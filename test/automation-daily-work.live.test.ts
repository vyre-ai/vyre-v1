// Real work every morning, on a real server: an agent writes a job that gives it work, a person turns it on, and at 8:00 each day the agent does the work with its tools and its answer comes back to the chat.
import test from "node:test";
import assert from "node:assert/strict";
import { DAY, boot, call, connect, newAgent, onOrder, seededDir, tenOClock, waitFor } from "./memory-live-kit.ts";

test("a job that gives its own agent work wakes that agent every morning, and only the finished text comes to the chat", { timeout: 170_000 }, async () => {
  const start = tenOClock();
  let ahead = start - Date.now();
  const d = await boot(seededDir(), undefined, undefined, { now: () => Date.now() + ahead });
  const pumping = setInterval(() => void d.hooks?.pump?.(), 100);
  try {
    await connect(d);
    const ok = async (cap: string, input: object): Promise<any> => { // standard-ok: answers of many calls, read loosely as a client would
      const r = await call(d, cap, input);
      assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data).slice(0, 500)}`);
      return r.data;
    };
    const agent = await newAgent(d, "Reader");
    const threadId = (await ok("chat.start", { kind: "chat", agentIds: [agent.id], idempotencyKey: "dk-chat" })).thread.threadId as string;
    await ok("threads.set_mode", { threadId, mode: "never" });
    type Said = { body?: string; author: { kind: string; id: string }; filledBy?: string };
    const said = async (): Promise<Said[]> => (await ok("chat.messages.list", { threadId })).messages as Said[];
    const answers = async (): Promise<Said[]> => (await said()).filter((m) => m.author.kind === "agent" && (m.body ?? "") !== "");

    const definition = {
      triggers: [{ key: "schedule", config: { cron: "0 8 * * *", timezone: "UTC", missed: "skip" } }],
      nodes: [
        { id: "work", key: "ai", input: { mode: "task", agentId: agent.id, prompt: "Read my new mail and pick what matters" }, next: ["say"] },
        { id: "say", key: "post_message", input: { threadId, text: "{{ steps.work.out.text }}" } },
      ],
    };
    onOrder.set("Make my morning job", `TOOL automations_create ${JSON.stringify({ name: "Morning mail", definition, idempotencyKey: "dk-job" })}`);
    onOrder.set("Read my new mail and pick what matters", `TOOL task_submit ${JSON.stringify({ taskId: "THIS_TASK", summary: "Two mails matter today" })}`);
    await ok("chat.post", { threadId, body: "Make my morning job", idempotencyKey: "dk-ask" });
    const job = await waitFor(async () => ((await ok("automations.list", {})).automations as { id: string; name: string }[]).find((a) => a.name === "Morning mail") ?? null);
    await waitFor(async () => (await answers())[0] ?? null);
    const before = (await answers()).length;
    await ok("automations.set_enabled", { automationId: job.id, enabled: true, idempotencyKey: "dk-on" });

    for (const day of [1, 2]) {
      ahead = start + day * DAY - 2 * 3_600_000 + 5_000 - Date.now(); // 8:00, that many mornings later
      const lines = await waitFor(async () => ((all) => (all.length >= day ? all : null))((await said()).filter((m) => m.body === "Two mails matter today")), 60_000);
      assert.equal(lines.length, day, `morning ${day}: the agent did the work and its answer is here`);
      assert.deepEqual(lines.map((m) => m.filledBy), lines.map(() => agent.id));
    }
    assert.equal((await answers()).length, before, "nobody answers the finished text");
  } finally {
    clearInterval(pumping);
    onOrder.clear();
    await d.stop();
  }
});
