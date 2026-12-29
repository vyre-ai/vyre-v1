// A question asked in a thread shows in the chat above as the thread's own card, answered in that thread. Never as an Allow or Deny with nothing behind it.
import test from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../clock.ts";
import { createLiveProvider } from "../provider/index.ts";
import type { LiveClient } from "../provider/types.ts";
import { boxAnswer } from "./box-answer.ts";
import { maps } from "./live.ts";
import type { Message, ThreadView } from "./queries.ts";
import type { RoomState } from "./view.ts";

type Ask = Extract<Message, { k: "ask" }>;
const msg = (messageId: string, threadSeq: number, blocks: unknown[]) => ({ messageId, threadSeq, author: { kind: "agent", id: "agt_chief" }, kind: "agent", body: "", blocks, createdAt: threadSeq * 1000, depth: 0, attachments: [], reactions: [], pinned: false });
const block = (id: string, type: string, data: unknown, state?: string) => ({ id, type, v: 1, traceId: "t", data, ...(state ? { state } : {}) });
const up = msg("m_up", 1, [block("s1", "turn_status", { state: "waiting", taskId: "blk_q" }), block("f1", "from_thread", { threadId: "th_job", messageId: "" })]);
const asked = (state?: string) => msg("m_q", 1, [block("blk_q", "question", { prompt: "Which light?", mode: "single", options: [{ key: "a", label: "Red" }] }, state)]);

async function open(job: unknown[] | "shut", said: unknown = up): Promise<Message[]> {
  const client: LiveClient = {
    session: { read: (k: "me" | "space" | "principals") => (k === "me" ? { id: "usr_me" } : k === "principals" ? [] : { id: "sp_1", kind: "personal" }), subscribe: () => () => {} },
    call: (cap, input) => {
      if (cap !== "chat.messages.list") return Promise.reject(new Error("unexpected " + cap));
      if ((input as { threadId: string }).threadId !== "th_job") return Promise.resolve({ messages: [said], hasMore: false });
      return job === "shut" ? Promise.reject(new Error("not found")) : Promise.resolve({ messages: job, hasMore: false });
    },
  };
  const data = createLiveProvider(client, maps, createTestClock(5000));
  return ((await data.get("room.thread", { thread: "th_main" })) as ThreadView).messages;
}

test("the thread's question is a card in the main chat, answered in the thread", async () => {
  const asks = (await open([asked()])).filter((m): m is Ask => m.k === "ask");
  assert.deepEqual(asks.map((a) => [a.id, a.question, a.in, a.yes, a.q?.block]), [["q:blk_q", "Which light?", "th_job", "", "blk_q"]]);
  const state = { head: { solo: true }, view: { messages: asks }, checking: {}, holds: {} } as unknown as RoomState;
  assert.equal(boxAnswer(state), null, "words typed in the main chat stay words for the main chat");
});

test("once answered in the thread it is one quiet line here too", async () => {
  const [a] = (await open([asked("approved")])).filter((m): m is Ask => m.k === "ask");
  assert.equal(a?.answered, "yes");
});

test("a thread that cannot be read leaves no buttons", async () => {
  assert.deepEqual((await open("shut")).filter((m) => m.k === "ask"), []);
});

const line = { ...msg("m_line", 1, [block("c1", "link_card", { lead: "Has a question", title: "Hall", target: { type: "thread", id: "th_job" } }, "done")]), kind: "system", body: "This job has a question for you." };
const plan = (state: string) => msg("m_p", 1, [block("blk_p", "plan", { planId: "pln_1", title: "Hall lights", steps: [{ text: "Buy bulbs" }], state: "proposed" }, state)]);

test("a plan from a job shows under the line that says the job asks, and is gone from here once decided", async () => {
  const asks = (await open([plan("waiting")], line)).filter((m): m is Ask => m.k === "ask");
  assert.deepEqual(asks.map((a) => [a.id, a.question, a.in, a.plan?.id]), [["plan:blk_p", "Hall lights", "th_job", "pln_1"]]);
  assert.deepEqual((await open([plan("approved")], line)).filter((m) => m.k === "ask"), [], "the line stays, no old card under it");
});
