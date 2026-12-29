// A job in its own thread that waits for a yes must not wait where nobody looks: the main chat gets the same card, from the thread, and it opens it. A booted server, with a stand-in for the AI.
import test from "node:test";
import assert from "node:assert/strict";
import { home, meanwhile } from "./support/home-job.ts";
import { waitFor } from "./support/eco-live.ts";

test("a job thread that waits for a yes shows it in the main chat too", async () => {
  const h = await home();
  try {
    let job = "";
    await meanwhile(h, "Message Noah: first words / second words", async (at) => void (job = at.job));
    assert.equal(await h.held(), 1);
    type Block = { type: string; data?: { threadId?: string; state?: string; text?: string } };
    const card = await waitFor(async () => (await h.lines(h.main)).find((m) => (m.blocks as Block[] | undefined)?.some((b) => b.type === "from_thread" && b.data?.threadId === job)) ?? null);
    assert.ok((card.blocks as Block[]).some((b) => b.type === "turn_status"), JSON.stringify(card.blocks));
  } finally {
    await h.d.stop();
  }
});
