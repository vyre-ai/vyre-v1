// The usual daily job on a real server: an agent writes it, a person turns it on, the clock starts it. Its message stands under the agent's name and nobody answers it.
import test from "node:test";
import assert from "node:assert/strict";
import { DAY, boot, call, connect, newAgent, onOrder, seededDir, tenOClock, waitFor } from "./memory-live-kit.ts";

test("a job an agent wrote and a person turned on posts by the clock: the agent is named, and does not answer it", { timeout: 110_000 }, async () => {
  const start = tenOClock();
  let ahead = start - Date.now();
  const d = await boot(seededDir(), undefined, undefined, { now: () => Date.now() + ahead });
  try {
    await connect(d);
    const ok = async (cap: string, input: object): Promise<any> => { // standard-ok: answers of many calls, read loosely as a client would
      const r = await call(d, cap, input);
      assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data).slice(0, 500)}`);
      return r.data;
    };
    const agent = await newAgent(d, "Reporter");
    const threadId = (await ok("chat.start", { kind: "chat", agentIds: [agent.id], idempotencyKey: "dw-chat" })).thread.threadId as string;
    await ok("threads.set_mode", { threadId, mode: "never" });
    type Said = { body?: string; author: { kind: string; id: string }; filledBy?: string };
    const said = async (): Promise<Said[]> => (await d.hooks?.pump?.(), (await ok("chat.messages.list", { threadId })).messages as Said[]);
    const answers = async (): Promise<Said[]> => (await said()).filter((m) => m.author.kind === "agent" && (m.body ?? "") !== "");

    const definition = { triggers: [{ key: "schedule", config: { cron: "0 8 * * *", timezone: "UTC", missed: "skip" } }], nodes: [{ id: "p", key: "post_message", input: { threadId, text: "PRICES has 3 lines." }, next: ["q"] }, { id: "q", key: "post_message", input: { threadId, text: "STOCK has 5 lines." }, askBeforeSending: true }] };
    onOrder.set("Tell me the prices", `TOOL automations_create ${JSON.stringify({ name: "Price list", definition, idempotencyKey: "dw-job" })}`);
    await ok("chat.post", { threadId, body: "Tell me the prices every morning", idempotencyKey: "dw-ask" });
    const job = await waitFor(async () => (await said(), ((await ok("automations.list", {})).automations as { id: string; name: string }[]).find((a) => a.name === "Price list")) ?? null);
    await waitFor(async () => (await answers())[0] ?? null);
    const before = (await answers()).length;
    await ok("automations.set_enabled", { automationId: job.id, enabled: true, idempotencyKey: "dw-on" });

    ahead = start + DAY - 2 * 3_600_000 + 5_000 - Date.now(); // 8:00 the next morning
    const line = await waitFor(async () => (await said()).find((m) => m.body === "PRICES has 3 lines.") ?? null);
    assert.deepEqual([line.author.id, line.filledBy], ["usr_olivia", agent.id]);
    // the second line waits for a yes: the yes lets it out, it does not make the words the person's
    const hold = await waitFor(async () => (await said(), (await ok("gate.holds.list", { states: ["held"] })).holds[0]) ?? null);
    await ok("tasks.act", { taskId: hold.taskId, action: "approve", idempotencyKey: "dw-yes" });
    const second = await waitFor(async () => (await said()).find((m) => m.body === "STOCK has 5 lines.") ?? null);
    assert.deepEqual([second.author.id, second.filledBy], ["usr_olivia", agent.id], "after a yes");
    await ok("chat.post", { threadId, body: "What did it say?", idempotencyKey: "dw-later" });
    await waitFor(async () => (await answers())[before] ?? null);
    assert.equal((await answers()).length, before + 1, "one answer: to the question, none to the job");
  } finally {
    onOrder.clear();
    await d.stop();
  }
});

test("a job an agent wrote before the update as a line that asks for work still gets that work done every morning", { timeout: 110_000 }, async () => {
  const start = tenOClock();
  let ahead = start - Date.now();
  const d = await boot(seededDir(), undefined, undefined, { now: () => Date.now() + ahead });
  try {
    await connect(d);
    const ok = async (cap: string, input: object): Promise<any> => { // standard-ok: answers of many calls, read loosely as a client would
      const r = await call(d, cap, input);
      assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data).slice(0, 500)}`);
      return r.data;
    };
    const agent = await newAgent(d, "Reader");
    const threadId = (await ok("chat.start", { kind: "chat", agentIds: [agent.id], idempotencyKey: "do-chat" })).thread.threadId as string;
    await ok("threads.set_mode", { threadId, mode: "never" });
    type Said = { body?: string; author: { kind: string; id: string }; filledBy?: string };
    const said = async (): Promise<Said[]> => (await d.hooks?.pump?.(), (await ok("chat.messages.list", { threadId })).messages as Said[]);
    const answers = async (): Promise<Said[]> => (await said()).filter((m) => m.author.kind === "agent" && (m.body ?? "") !== "");
    const definition = { triggers: [{ key: "schedule", config: { cron: "0 8 * * *", timezone: "UTC", missed: "skip" } }], nodes: [{ id: "p", key: "post_message", input: { threadId, text: "MAIL: read it and tell me what matters" } }] };
    onOrder.set("Make my morning job", `TOOL automations_create ${JSON.stringify({ name: "Old mail job", definition, idempotencyKey: "do-job" })}`);
    await ok("chat.post", { threadId, body: "Make my morning job", idempotencyKey: "do-ask" });
    const job = await waitFor(async () => (await said(), ((await ok("automations.list", {})).automations as { id: string; name: string }[]).find((a) => a.name === "Old mail job")) ?? null);
    await waitFor(async () => (await answers())[0] ?? null);
    // as it was saved before the update
    d.db!.run("UPDATE automations_versions SET authors = replace(authors, ',\"told\":true', '') WHERE automation_id = ?", job.id);
    const before = (await answers()).length;
    await ok("automations.set_enabled", { automationId: job.id, enabled: true, idempotencyKey: "do-on" });
    for (const day of [1, 2]) {
      ahead = start + day * DAY - 2 * 3_600_000 + 5_000 - Date.now(); // 8:00, that many mornings later
      await waitFor(async () => (await answers())[before + day - 1] ?? null, 40_000);
      assert.equal((await said()).filter((m) => m.body?.startsWith("MAIL:") && m.author.kind === "person").length, day, `morning ${day}`);
    }
  } finally {
    onOrder.clear();
    await d.stop();
  }
});
