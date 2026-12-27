// A stranger's words and a job typed on Home: what they mark, and when the job then waits for a yes. A booted server, with a stand-in for the AI. The jobs themselves: test/home-job.live.test.ts.
import test from "node:test";
import assert from "node:assert/strict";
import { waitFor } from "./support/live.ts";
import { home, order, SENT } from "./support/home-job.ts";
import type { Home } from "./support/home-job.ts";

test("a stranger's words read in a job mark the main chat, once its agent reads how the job ended", async () => {
  const h = await home();
  try {
    h.before.end = (threadId) => threadId !== h.main && h.mark(threadId);
    const id = await h.type(order(1));
    const job = await waitFor(async () => (await h.lines(h.main), (await h.under(id))[0] ?? null));
    await waitFor(async () => (await h.lines(h.main)).some((m) => (m.body ?? "").includes(SENT)) || null);
    await h.quiet();
    assert.equal(h.marked(job.threadId), true);
    await h.type("Good morning");
    await waitFor(async () => (await h.lines(h.main)).some((m) => m.body === "Hello.") || null);
    await h.quiet();
    assert.equal(h.read.get(h.main)!.includes(SENT), false, "the line is for the person: the agent is not handed it");
    assert.equal(h.marked(h.main), false, "so nothing came in yet");
    await h.type("What became of it?");
    const answer = await waitFor(async () => (await h.lines(h.main)).find((m) => /I read it|Not there/.test(m.body ?? "")) ?? null);
    assert.equal(answer.body, "I read it.");
    assert.equal(h.marked(h.main), true, "the agent read the line, so its chat is marked");
  } finally {
    await h.d.stop();
  }
});

/** One order typed on Home, carried through: was it done, or does it wait for a yes? */
async function carried(h: Home): Promise<"done" | "asks"> {
  const id = await h.type(order(1));
  const job = await waitFor(async () => (await h.lines(h.main), (await h.under(id))[0] ?? null));
  return waitFor(async () => {
    if ((await h.did("gate.holds.list", { states: ["held"] })).holds.length > 0) return "asks" as const;
    return (await h.lines(job.threadId)).some((m) => (m.body ?? "").includes(SENT)) ? ("done" as const) : null;
  }, 30_000);
}

test("a main chat that once read a stranger's words does not make the person's next order wait", async () => {
  const h = await home();
  try {
    h.mark(h.main);
    assert.equal(await carried(h), "done", "the words are the person's own, as in any other chat");
  } finally {
    await h.d.stop();
  }
});

const STRANGER: [string, (h: Home, threadId: string, messageId: string) => void][] = [
  ["read in the main chat while the job runs", (h, threadId) => void (threadId !== h.main && h.mark(h.main))],
  ["read in the job", (h, threadId) => void (threadId !== h.main && h.mark(threadId))],
  [
    "in the typed message itself",
    (h, threadId, messageId) => void (threadId === h.main && h.d.db!.run("INSERT INTO gate_text_source (id, source, thread_id, at) VALUES (?, 'mail:x', NULL, ?)", messageId, Date.now())),
  ],
];
for (const [what, mark] of STRANGER)
  test(`a stranger's words ${what} make the job wait for a yes`, async () => {
    const h = await home();
    try {
      h.before.act = (threadId, messageId) => mark(h, threadId, messageId);
      assert.equal(await carried(h), "asks");
    } finally {
      await h.d.stop();
    }
  });

