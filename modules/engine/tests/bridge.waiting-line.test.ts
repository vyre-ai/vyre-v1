// The line Vyre writes when an agent has not started on a message (chat.waiting_line), as the engine takes it: it wakes the one agent it names, for the person the work is for, and nobody is taken to have said it.
import test from "node:test";
import assert from "node:assert/strict";
import { createBridge } from "../handlers/bridge.ts";
import { harness } from "../fixtures/harness.ts";
import type { EngineCtx } from "../projections.ts";

const CHAT = "thr_waiting_line";
const LENA = "agt_lena";
const DEX = "agt_dex";

async function wake() {
  const author = { kind: "service", id: "svc_host" };
  const h = harness();
  const bridge = createBridge({
    postAs: async () => undefined,
    callAs: async (cap, input) => {
      if (cap === "threads.get")
        return {
          thread: {
            threadId: CHAT,
            kind: "chat",
            starter: "usr_noah",
            agents: [
              { agentId: LENA, mode: "lead" },
              { agentId: DEX, mode: "listen" },
            ],
            participants: [{ kind: "person", id: "usr_noah" }],
            agentRepliesInThreads: false,
          },
        };
      if (cap === "chat.messages.list") return { messages: [] };
      if (cap === "chat.message.get")
        return {
          message: {
            messageId: (input as { messageId: string }).messageId,
            threadId: CHAT,
            threadSeq: 1,
            author,
            // an agent may be called anything, so its name can read like a call to everyone
            body: "Both of you has not started on a message here for 5 minutes. Please look at it.",
            blocks: [],
            mentions: [{ kind: "agent", id: LENA }],
            depth: 0,
          },
        };
      return {};
    },
  });
  const eng = h.runtime({ openSession: async () => ({}) as never, schedule: () => () => {} });
  bridge.attach(eng);
  const taken: Array<Record<string, unknown>> = [];
  const receive = eng.receive.bind(eng);
  eng.receive = (m) => {
    taken.push(m as unknown as Record<string, unknown>);
    return receive(m);
  };
  await bridge.onEvent(h.ctx as unknown as EngineCtx, {
    name: "message.received",
    payload: { messageId: "msg_line", threadId: CHAT, author, actingFor: "usr_noah", job: true, mentions: [{ kind: "agent", id: LENA }], depth: 0 },
  });
  const woken = (
    h.ctx.db.all("SELECT agent_id FROM engine_thread_queue WHERE thread_id = ? ORDER BY qseq", CHAT) as Array<{ agent_id: string }>
  ).map((r) => r.agent_id);
  return { taken, woken };
}

test("Vyre's line wakes only the agent it names, works for the person, and counts as nobody's own words", async () => {
  const { taken, woken } = await wake();
  assert.equal(taken.length, 1);
  assert.deepEqual([taken[0]!["author"], taken[0]!["job"]], [{ kind: "agent", id: "svc_host" }, "usr_noah"]);
  assert.deepEqual(woken, [LENA]);
});
