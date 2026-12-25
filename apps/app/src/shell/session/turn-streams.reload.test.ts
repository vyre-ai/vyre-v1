// A chat opened while an agent writes (a reload, a second device, a lost connection) shows the words written before it was opened, with the app's own registry of turns.
import test from "node:test";
import assert from "node:assert/strict";
import { createTurnStreams } from "./turn-streams.ts";
import { createStreamStore } from "../../../../../ui/src/stream/store.ts";
import { createLiveProvider } from "../../../../../ui/src/v2/provider/index.ts";
import { clock, fakeClient, tick } from "../../../../../ui/src/v2/provider/fake-client.ts";

const T = "thr_1";
const piece = (at: number, text: string) => ({ t: "turn", turn: "trn_1", delta: { threadId: T, agentId: "agt_dex", kind: "delta", at, text } });

function opened(answer: () => unknown) {
  // the registry shows new words a few at a time on a timer: it runs when the test says so
  const beats: (() => void)[] = [];
  const turns = createTurnStreams({ setTimer: (fn, ms) => (ms < 1000 ? beats.push(fn) : 0), clearTimer: () => undefined, makeStore: () => createStreamStore({ request: (cb) => beats.push(() => cb(0)), cancel: () => undefined }) });
  const shown = async (): Promise<void> => {
    await tick();
    while (beats.length) beats.shift()!();
  };
  const asked: unknown[] = [];
  const call = async (cap: string, input: unknown): Promise<unknown> => {
    asked.push([cap, input]);
    return answer();
  };
  const words: string[] = [];
  const h = createLiveProvider({ ...fakeClient(), call, turns }, {}, clock()).stream("session.turns", { thread: T }, {
    frame: (f) => {
      const x = f as { type: string; text?: string };
      if (x.type === "text") words.push(x.text ?? "");
    },
    state: () => undefined,
  });
  return { turns, asked, words, h, shown };
}

test("opened in the middle of a reply: the words so far show at once, and the next ones follow", async () => {
  const o = opened(() => ({ turns: [{ turnId: "trn_1", agentId: "agt_dex", text: "one two " }] }));
  await o.shown();
  assert.equal(o.words.at(-1)?.trim(), "one two");
  assert.deepEqual(o.asked, [["engine.live_turns", { threadId: T }]]);
  o.turns.onFrame(piece(8, "three "));
  await o.shown();
  assert.equal(o.words.at(-1)?.trim(), "one two three");
  o.h.close();
});

test("a piece whose beginning is missing asks again, and the words are whole", async () => {
  let soFar: unknown[] = [];
  const o = opened(() => ({ turns: soFar }));
  await tick();
  soFar = [{ turnId: "trn_1", agentId: "agt_dex", text: "one two " }];
  o.turns.onFrame(piece(8, "three "));
  await o.shown();
  assert.equal(o.words.at(-1)?.trim(), "one two three");
  o.h.close();
});

test("words that are only for someone else, or an answer that fails, are not asked for with every piece", async () => {
  for (const answer of [() => ({ turns: [{ turnId: "trn_1", agentId: "agt_dex", text: "" }] }), () => Promise.reject(new Error("no"))]) {
    const o = opened(answer);
    await tick();
    for (let i = 1; i < 30; i++) {
      o.turns.onFrame(piece(i * 5, "more "));
      await tick();
    }
    assert.ok(o.asked.length <= 4, `asked ${o.asked.length} times`);
    assert.deepEqual(o.words, []);
    o.h.close();
  }
});

test("a closed chat asks nothing more", async () => {
  const o = opened(() => ({ turns: [] }));
  await tick();
  o.h.close();
  o.turns.onFrame(piece(8, "three "));
  await tick();
  assert.equal(o.asked.length, 1);
});
