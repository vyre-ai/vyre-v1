// A question asked inside a thread must not wait where nobody looks: the main chat gets a line that opens the thread, without the thread\x27s words. A booted server, with a stand-in for the AI.
import test from "node:test";
import assert from "node:assert/strict";
import { ASKS, home } from "./support/home-job.ts";
import { waitFor } from "./support/eco-live.ts";

test("a question asked in a thread shows in the main chat too", async () => {
  const h = await home();
  try {
    const id = await h.type(`Message Noah: ${ASKS}`);
    const job = await waitFor(async () => (await h.lines(h.main), (await h.under(id))[0] ?? null));
    type Block = { type: string; data?: { threadId?: string } };
    const has = (lines: { blocks?: Block[] }[], type: string): boolean => lines.some((m) => m.blocks?.some((b) => b.type === type));
    await waitFor(async () => (has(await h.lines(job.threadId), "question") ? true : null), 30_000);
    await h.quiet();
    const main = await h.lines(h.main);
    const card = main.find((m) => m.blocks?.some((b) => b.type === "from_thread" && (b.data as { threadId?: string }).threadId === job.threadId));
    assert.ok(card, "main chat: " + JSON.stringify(main.map((m) => [m.body, m.blocks?.map((b) => b.type)])));
    assert.ok(!JSON.stringify(card).includes("Which light?"), JSON.stringify(card));
    // the card drawn in the main chat answers the thread's own block (ui/src/v2/room/thread-asks.ts)
    const waits = card.blocks?.find((b) => b.type === "turn_status") as { data?: { taskId?: string } };
    const asked = (await h.lines(job.threadId)).flatMap((m) => m.blocks ?? []).find((b) => (b as { id?: string }).id === waits.data?.taskId) as { type?: string } | undefined;
    assert.equal(asked?.type, "question", "the main chat names the block that asks");
    await h.did("chat.answer_block", { threadId: job.threadId, blockId: waits.data?.taskId, answer: { keys: ["a"] } });
    await h.quiet();
    const after = (await h.lines(job.threadId)).flatMap((m) => m.blocks ?? []).find((b) => (b as { id?: string }).id === waits.data?.taskId) as { state?: string };
    assert.notEqual(after.state ?? "waiting", "waiting");
  } finally {
    await h.d.stop();
  }
});

test("a plan proposed in a thread leaves the main chat a line that names the thread, and is approved there", async () => {
  const h = await home();
  try {
    type Block = { id?: string; type: string; state?: string; data?: { lead?: string; planId?: string; target?: { id?: string } } };
    const blocks = async (threadId: string): Promise<Block[]> => (await h.lines(threadId)).flatMap((m) => (m as { blocks?: Block[] }).blocks ?? []);
    const id = await h.type("Message Noah: show me the plan");
    const job = await waitFor(async () => (await h.lines(h.main), (await h.under(id))[0] ?? null));
    await waitFor(async () => ((await blocks(job.threadId)).some((b) => b.type === "plan") ? true : null), 30_000);
    await h.quiet();
    // what ui/src/v2/room/thread-asks.ts reads to draw the plan card in the main chat
    assert.ok((await blocks(h.main)).some((b) => b.type === "link_card" && b.data?.lead === "Has a question" && b.data.target?.id === job.threadId));
    const plan = (await blocks(job.threadId)).find((b) => b.type === "plan")!;
    assert.equal(plan.state, "waiting");
    await h.did("chat.approve_plan", { threadId: job.threadId, planId: plan.data?.planId });
    await h.quiet();
    assert.notEqual((await blocks(job.threadId)).find((b) => b.id === plan.id)?.state, "waiting");
  } finally {
    await h.d.stop();
  }
});
