// A chat a wake opened answers its people like any other (walk of 24 Dec 2026): a goal with two agents was opened with both of them listening, so its owner's next message reached nobody, and nothing said so.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/harness.ts";
import { onGoalEvent } from "../handlers/goal-wake.ts";
import { openThread } from "../handlers/task-baton.ts";
import { scriptedProvider } from "../../../agent/src/turn-engine/scripted-session.ts";

const LEAD = "agt_lead",
  HELPER = "agt_helper",
  OWNER = "usr_owner";

function scene(kind: "chat" | "thread", leadMode: "lead" | "listen", scope?: { scopeType: string; scopeId: string }) {
  const h = harness({
    threads: [
      {
        threadId: "thr_1",
        kind,
        starter: OWNER,
        agents: [
          { agentId: HELPER, mode: "listen" },
          { agentId: LEAD, mode: leadMode },
        ],
      },
    ],
  });
  const provider = scriptedProvider({ script: [{ type: "text", text: "On it." }, { type: "done" }] });
  const engine = h.runtime({ openSession: provider.openSession });
  const host = {
    call: async (cap: string, input: unknown) => {
      if (cap === "goals.wake_claim") return { claimed: true, threadId: "thr_1", leadAgentId: LEAD, owner: OWNER };
      if (cap === "agents.outside.usable") return { usable: true };
      if (cap === "tasks.get") return { task: { assigned: { kind: "agent", id: LEAD }, createdBy: OWNER } };
      const r = await h.ctx.call(cap, input);
      return cap === "threads.get" && scope
        ? { thread: { ...(r as { thread: Record<string, unknown> }).thread, ...scope } }
        : r;
    },
    now: () => h.clock.t,
    log: () => undefined,
  };
  const says = () =>
    engine.receive({
      threadId: "thr_1",
      author: { kind: "person", id: OWNER },
      mentions: [],
      depth: 0,
      body: "How is the first article going?",
    }).responders;
  return { h, engine, host, says };
}

test("after a goal woke its lead, a message that names nobody is answered by that lead, also with a second agent in the chat", async () => {
  const s = scene("chat", "lead");
  const woken = await onGoalEvent(s.h.ctx, s.host, s.engine, {
    name: "goal.woken",
    payload: { goalId: "gol_1", wakeId: "gwk_1", attempt: 1 },
  });
  assert.deepEqual(woken, [LEAD]);
  await s.engine.idle("thr_1");
  assert.deepEqual(s.says(), [LEAD]);
  await s.engine.idle("thr_1");
});

test("after a task woke its agent, a person's message in the task's thread is answered by the agent that works it", async () => {
  const s = scene("thread", "listen", { scopeType: "task", scopeId: "tsk_1" });
  assert.equal(await openThread(s.h.ctx.db, s.host, s.engine, "thr_1", LEAD, OWNER), true);
  assert.deepEqual(s.says(), [LEAD]);
  await s.engine.idle("thr_1");
});
