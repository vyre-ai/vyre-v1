// A channel shows who works in the replies under its messages: only those the person who looks may read, and never a helper's chat.
import test from "node:test";
import assert from "node:assert/strict";
import { bindBridge, liveTurns } from "../handlers/bridge.ts";
import type { Bridge } from "../handlers/bridge.ts";
import type { EngineCtx } from "../projections.ts";

const THREADS: Record<string, { kind: string; parentThreadId?: string }> = {
  thr_channel: { kind: "channel" },
  thr_reply: { kind: "thread", parentThreadId: "thr_channel" },
  thr_closed: { kind: "thread", parentThreadId: "thr_channel" },
  thr_helper: { kind: "helper", parentThreadId: "thr_channel" },
  thr_other: { kind: "thread", parentThreadId: "thr_elsewhere" },
};

async function ask(input: { threadId: string; replies?: boolean }, refusal = "validation.not_found") {
  const told: unknown[] = [];
  bindBridge({
    writingIn: () => Object.keys(THREADS),
    liveTurns: (threadId: string, who?: string) => (told.push([threadId, who]), [{ turnId: "trn_" + threadId, agentId: "agt_nova", text: "" }]),
  } as unknown as Bridge);
  const ctx = {
    principal: { kind: "person", id: "usr_dana" },
    call: async (_cap: string, i: { threadId: string }) => {
      if (i.threadId === "thr_closed") throw Object.assign(new Error("no"), { error: { code: refusal } });
      return { thread: { threadId: i.threadId, ...THREADS[i.threadId] } };
    },
  } as unknown as EngineCtx;
  try {
    return { turns: (await liveTurns(ctx, input)).turns.map((t) => [t.turnId, t.threadId]), told };
  } finally {
    bindBridge(null);
  }
}

test("asked for the replies too, a channel names the work in them with its thread, as the person who looks may see it", async () => {
  const { turns, told } = await ask({ threadId: "thr_channel", replies: true });
  assert.deepEqual(turns, [["trn_thr_channel", undefined], ["trn_thr_reply", "thr_reply"]]);
  assert.deepEqual(told, [["thr_channel", "usr_dana"], ["thr_reply", "usr_dana"]], "nothing is read of a thread that is closed to them");
});

test("asked for one chat, only its own work is named", async () => {
  assert.deepEqual((await ask({ threadId: "thr_channel" })).turns, [["trn_thr_channel", undefined]]);
});

test("a thread that could not be read for another reason is an error, not a quiet channel", async () => {
  await assert.rejects(ask({ threadId: "thr_channel", replies: true }, "internal.error"));
});
