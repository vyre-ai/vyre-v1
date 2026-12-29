// A helper can end before the baton has noted that it watches it. The end is not lost: a failure still reaches a person, and a good answer is still handed in.
import test from "node:test";
import assert from "node:assert/strict";
import { DOER, MIN, scene, task } from "./baton-scene.ts";
import { onTurnEnded } from "../handlers/task-baton.ts";

const helper = (threadId: string) => scene(task({ workerThread: threadId, workingNotes: { "worker.kind": "helper" } }));
const ended = (s: ReturnType<typeof helper>, threadId: string, type: "turn.failed" | "turn.completed") =>
  onTurnEnded(s.h.ctx, s.host, s.engine, { type, threadId, agentId: DOER, ...(type === "turn.failed" ? { code: "provider.rate_limited" } : {}) } as never);

test("a helper that fails at once still gets its card", async () => {
  const s = helper("thr_early_fail");
  await ended(s, "thr_early_fail", "turn.failed");
  await s.wake();
  s.h.advance(31 * MIN);
  await s.sweep();
  s.h.advance(600 * MIN);
  await s.sweep();
  assert.equal(s.sent.filter((c) => c.cap === "tasks.create").length, 1);
});

test("a helper that answers at once is still handed in", async () => {
  const s = helper("thr_early_done");
  const submitted: unknown[] = [];
  const call = s.host.call;
  s.host.call = async (cap, input, as) => (cap === "tasks.submit" ? void submitted.push(input) : await call(cap, input, as)) as never;
  await ended(s, "thr_early_done", "turn.completed");
  await s.wake();
  assert.equal(submitted.length, 1);
});

test("a helper that handed in mid-answer and is reopened is not handed in again by the old end", async () => {
  const t = task({ workerThread: "thr_early_reopen", workingNotes: { "worker.kind": "helper" } });
  const s = scene(t);
  const submitted: unknown[] = [];
  const call = s.host.call;
  s.host.call = async (cap, input, as) => (cap === "tasks.submit" ? void submitted.push(input) : await call(cap, input, as)) as never;
  await s.wake();
  t.state = "done";
  await s.wake();
  await ended(s, "thr_early_reopen", "turn.completed"); // the answer that handed in finishes after the baton is gone
  t.state = "todo";
  await s.wake();
  assert.equal(submitted.length, 0);
});
