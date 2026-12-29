// A helper that failed, on a booted daemon: its person gets the card, presses Start again, and the helper works again in its own chat with its brief, and its result reaches the chat that started it. Only
// the model is scripted.
import test from "node:test";
import assert from "node:assert/strict";
import { claimedSpace, hostLog, scriptedModel, stop, waitFor } from "./support/eco-live.ts";

type Msg = { body: string; blocks?: Array<{ type: string; data?: Record<string, unknown> }> };
type Card = { task: { id: string; kind: string; title: string } };

test("Start again on the card of a failed helper: it has its brief again, and its result reaches the chat", async () => {
  let lead = "";
  let chat = "";
  let late = 0;
  const turns: string[] = [];
  const model = scriptedModel(async function* (input, run) {
    if (input.agent.id !== lead) return;
    if (input.threadId === chat) {
      if (/start the helper/.test(input.trigger?.body ?? "")) {
        yield* run("tool_search", { query: "sub task helper" });
        yield* run("sub_task_model", { threadId: input.threadId, title: "Read the offers", instruction: "Read the three offers and name the cheapest.", idempotencyKey: "again-1" });
        yield { type: "text", text: "Started a helper." };
      }
      return;
    }
    turns.push(JSON.stringify(input));
    if (turns.length === 1) throw new Error("the helper fell over");
    yield { type: "text", text: "The cheapest offer is from Baker." };
  });
  const s = await claimedSpace(model, "Crew Co", { now: () => Date.now() + late });
  lead = s.assistant;
  const said = async () => (await s.api("chat.messages.list", { threadId: chat, limit: 100 })).messages as Msg[];
  try {
    chat = (await s.api("chat.start", { kind: "chat", agentIds: [lead], title: "Offers", idempotencyKey: "again-chat" })).thread.threadId as string;
    await s.api("chat.post", { threadId: chat, body: "start the helper", mentions: [{ kind: "agent", id: lead }], idempotencyKey: "again-ask" });
    const state = async () => ((await s.api("engine.helpers.status", { threadId: chat })).helpers as Array<{ state: string }>)[0]?.state;
    await waitFor(async () => ((await state()) === "failed" ? true : null), 40_000, () => hostLog(s.d));

    const card = await waitFor(
      async () => {
        // inside the wait: the server may write down that the helper stopped a moment after its state says so
        late += 31 * 60_000;
        await s.d.hooks!.runPeriodic("engine.task_baton_sweep");
        return ((await s.api("tasks.needs_you", {})).items as Card[]).find((i) => i.task.kind === "unblock") ?? null;
      },
      20_000,
      () => hostLog(s.d),
    );
    assert.match(card.task.title, / stopped before "Read the offers" was finished\.$/);
    assert.equal(turns.length, 1, "it does not start by itself");

    await s.api("tasks.act", { taskId: card.task.id, action: "resolved", idempotencyKey: "again-press" });
    await waitFor(async () => ((await state()) === "done" ? true : null), 40_000, () => `${turns.length} turns ${hostLog(s.d)}`);
    assert.equal(turns.length, 2, "started once");
    assert.match(turns[1]!, /Read the three offers and name the cheapest\./, "it has its brief again");
    const result = await waitFor(
      async () => (await said()).find((m) => /cheapest offer is from Baker/.test(JSON.stringify(m))) ?? null,
      20_000,
      () => hostLog(s.d),
    );
    assert.ok(result.blocks?.some((b) => b.type === "helper"), "the result stands as the line of a helper");
    assert.deepEqual(((await s.api("tasks.needs_you", {})).items as Card[]).filter((i) => i.task.kind === "unblock"), [], "nothing waits any more");
  } finally {
    await stop(s.d);
  }
});
