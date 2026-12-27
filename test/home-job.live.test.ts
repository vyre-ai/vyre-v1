// A job typed on Home gets a thread of its own under the person's message, opened by Vyre at the agent's first real act. The main chat stays free, the order still counts as the person's own, and nothing in the
// main chat says that anything was stopped. Talk that needs no act stays where it was typed. A booted server, with a stand-in for the AI.
import test from "node:test";
import assert from "node:assert/strict";
import { waitFor } from "./support/live.ts";
import { home, order, PEOPLE, SENT } from "./support/home-job.ts";
import type { Home } from "./support/home-job.ts";

test("an order typed on Home is done in its own thread, as the person's own order, and the main chat shows no stopped turn", async () => {
  const h = await home();
  try {
    const id = await h.type(order(1));
    const job = await waitFor(async () => (await h.lines(h.main), (await h.under(id))[0] ?? null));
    await waitFor(async () => (await h.lines(job.threadId)).some((m) => (m.body ?? "").includes(SENT)) || null);
    await h.quiet();
    const inThread = await h.lines(job.threadId);
    assert.ok(inThread.some((m) => m.author.kind === "person" && m.body === order(1)), "the person's own words stand in the thread");
    assert.equal((await h.did("gate.holds.list", { states: ["held"] })).holds.length, 0, "nobody is asked for what they just ordered");
    const inMain = await h.lines(h.main);
    assert.equal(inMain.some((m) => m.author.kind === "agent" && !m.blocks?.some((b) => b.type === "link_card") && /On it|It waits/.test(m.body ?? "")), false, "no half answer is left in the main chat");
    assert.equal(
      inMain.some((m) => m.blocks?.some((b) => b.type === "turn_status" && b.data?.["state"] !== "note")),
      false,
      "no stopped or failed line is in the main chat",
    );
    assert.equal((await h.under(id)).length, 1);
    const ends = inMain.flatMap((m) => (m.blocks ?? []).filter((b) => b.type === "link_card" && b.data?.["lead"] === "Done").map((b) => [m.body, (b.data?.["target"] as { id?: string }).id]));
    assert.equal(ends.length, 1, "the main chat says once that it is done");
    assert.equal(ends[0]![0], SENT, "in the agent's closing words");
    assert.equal(ends[0]![1], job.threadId, "and opens the thread");
  } finally {
    await h.d.stop();
  }
});

/** How often the words of job `n` stand in anybody's chat: what was really sent. */
const sent = (h: Home, n: number): number => h.d.db!.all("SELECT 1 FROM chat_message WHERE body = ?", `light ${n} is on`).length;

// A later order takes back what was not sent yet (it may be a change of mind), so some of these jobs ask first. Which ones depends on how far each one is, and none may be lost or sent before its yes.
test("five jobs for five people typed one after another get five threads, and each is sent once, with a yes where it is asked for", async () => {
  const h = await home(5);
  try {
    const ids: string[] = [];
    for (let n = 1; n <= 5; n++) ids.push(await h.type(order(n, PEOPLE[n - 1])));
    const jobs = await waitFor(async () => {
      await h.lines(h.main);
      const all = await Promise.all(ids.map((id) => h.under(id)));
      return all.every((t) => t.length > 0) ? all : null;
    }, 30_000);
    for (const [i, own] of jobs.entries()) assert.equal(own.length, 1, `job ${i + 1} has one thread`);
    await h.quiet();
    const { holds } = (await h.did("gate.holds.list", { states: ["held"] })) as { holds: { taskId: string }[] };
    const went = [1, 2, 3, 4, 5].reduce((sum, n) => sum + sent(h, n), 0);
    assert.equal(went + holds.length, 5, "each job was sent or asks, and none does both");
    for (const { taskId } of holds) await h.did("tasks.act", { taskId, action: "approve" });
    await waitFor(async () => (await h.lines(h.main), [1, 2, 3, 4, 5].every((n) => sent(h, n) > 0)) || null, 30_000);
    await h.quiet();
    assert.deepEqual([1, 2, 3, 4, 5].map((n) => sent(h, n)), [1, 1, 1, 1, 1], "each was sent once");
    for (const [i, own] of jobs.entries()) {
      const said = (await h.lines(own[0]!.threadId)).filter((m) => m.author.kind === "person").map((m) => m.body);
      assert.deepEqual(said, [order(i + 1, PEOPLE[i])], "a thread holds its own job and no other");
    }
  } finally {
    await h.d.stop();
  }
});

test("jobs typed on Home, each when the one before is done, are all sent without a question", async () => {
  const h = await home(3);
  try {
    for (let n = 1; n <= 3; n++) {
      await h.type(order(n, PEOPLE[n - 1]));
      await waitFor(async () => (await h.lines(h.main), sent(h, n) > 0 || (await h.held()) > 0) || null, 30_000);
      await h.quiet();
      assert.equal(await h.held(), 0, `nobody is asked for job ${n}`);
      assert.equal(sent(h, n), 1);
    }
  } finally {
    await h.d.stop();
  }
});

test("talk on Home that needs no act stays in the main chat", async () => {
  const h = await home();
  try {
    const id = await h.type("Good morning");
    await waitFor(async () => (await h.lines(h.main)).some((m) => m.body === "Hello.") || null);
    await h.quiet();
    assert.deepEqual(await h.under(id), []);
  } finally {
    await h.d.stop();
  }
});
