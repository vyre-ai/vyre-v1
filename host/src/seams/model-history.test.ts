// The server's own look at who changed which AI model: only that, all of it, and never an empty answer when it can not be read.
import test from "node:test";
import assert from "node:assert/strict";
import type { ReadQuery, StoredEvent } from "../../../kernel/src/log/types.ts";
import { createModelHistory } from "./model-history.ts";

const event = (seq: number, payload: unknown, enc = 0): StoredEvent => ({ seq, enc, type: "agent.model_changed", payload: new TextEncoder().encode(JSON.stringify(payload)) }) as unknown as StoredEvent;
const change = (n: number) => ({ threadId: `thr_${n}`, agentId: "agt_1", model: "m", by: "usr_1" });
/** a log that answers as the real one: after a number, at most so many */
const log = (events: StoredEvent[], asked: ReadQuery[] = []) => async (q: ReadQuery) => {
  asked.push(q);
  return events.filter((e) => e.seq > (q.after ?? 0)).slice(0, q.limit);
};

test("a long history is read to its end, and only model changes are asked for", async () => {
  const asked: ReadQuery[] = [];
  const events = Array.from({ length: 2000 }, (_, i) => event((i + 1) * 3, { ...change(i), provider: "p", more: "text" }));
  const got = await createModelHistory(log(events, asked))();
  assert.deepEqual(got, events.map((_, i) => change(i)));
  assert.deepEqual([...new Set(asked.map((q) => q.type))], ["agent.model_changed"]);
});

test("an entry that is closed or says too little is left out", async () => {
  const got = await createModelHistory(log([event(1, change(1), 1), event(2, null), event(3, { threadId: "thr_3" }), event(4, change(4))]))();
  assert.deepEqual(got, [change(4)]);
});

test("a history that can not be read is an error", async () => {
  await assert.rejects(createModelHistory(async () => Promise.reject(new Error("no disk")))(), /no disk/);
});
