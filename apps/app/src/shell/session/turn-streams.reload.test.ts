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

const frame = (delta: Record<string, unknown>) => ({ t: "turn", turn: "trn_1", delta: { threadId: T, agentId: "agt_dex", ...delta } });
const row = (more: Record<string, unknown> = {}) => ({ turnId: "trn_1", agentId: "agt_dex", text: "", ...more });
const step = (id: string, at: number, state: string) => ({ id, name: "Read", at, say: id, state, kind: "tool" });

test("opened in the middle of the work: the thinking, the steps and the clock are back, and what follows joins them once", () => {
  let now = 100_000;
  const t = createTurnStreams({ now: () => now, setTimer: () => 0, clearTimer: () => undefined });
  t.onFrame(frame({ kind: "thinking", at: 50, from: 6, text: "price" })); // its beginning was never seen here
  t.onFrame(frame({ kind: "steps", steps: [{ phase: "result", ...step("s2", 40, "done"), ok: true, ms: 5 }] }));
  t.seed(T, [row({ elapsed: 60_000, thoughts: [{ at: 10, text: "Hm." }, { at: 50, text: "First price" }], steps: [step("s1", 20, "done"), step("s2", 40, "running")] })]);
  const a = () => t.activityOf("turn:trn_1")!.get();
  assert.equal(a().startedAt, 40_000);
  assert.deepEqual(a().thoughts, [{ at: 10, text: "Hm." }, { at: 50, text: "First price" }]);
  assert.deepEqual(a().steps.map((s) => [s.id, s.state]), [["s1", "done"], ["s2", "done"]], "a step that ended here does not start again");
  now += 1_000;
  t.onFrame(frame({ kind: "thinking", at: 50, from: 6, text: "price" }));
  t.onFrame(frame({ kind: "thinking", at: 50, from: 11, text: " list" }));
  assert.equal(a().thoughts.at(-1)!.text, "First price list");
});

test("a long silent step is not taken for a dead turn: the host is asked, and only a turn it no longer has goes", async () => {
  const due: { fn: () => void; ms: number }[] = [];
  const t = createTurnStreams({ setTimer: (fn, ms) => { const h = { fn, ms }; due.push(h); return h; }, clearTimer: (h) => void due.splice(due.indexOf(h as (typeof due)[number]), 1) });
  let has = true;
  let asked = 0;
  const seen: string[] = [];
  const call = async (): Promise<unknown> => (asked++, { turns: has ? [row()] : [] });
  const h = createLiveProvider({ ...fakeClient(), call, turns: t }, {}, clock()).stream("session.turns", { thread: T }, { frame: (f) => seen.push((f as { type: string }).type), state: () => undefined });
  t.onFrame(frame({ kind: "start" }));
  await tick();
  const silence = async (): Promise<void> => { const d = due.find((x) => x.ms === 90_000)!; due.splice(due.indexOf(d), 1); d.fn(); await tick(); };
  for (let i = 0; i < 6; i++) await silence();
  assert.equal(t.turnsOf(T).length, 1);
  assert.ok(asked >= 7);
  has = false;
  await silence();
  assert.equal(t.turnsOf(T).length, 0);
  assert.equal(seen.at(-1), "end");
  h.close();
});

test("a link that drops and comes back shows the work again", async () => {
  const o = opened(() => ({ turns: [row({ text: "one two " })] }));
  await o.shown();
  o.turns.reset();
  o.turns.onFrame(piece(8, "three "));
  await o.shown();
  assert.equal(o.words.at(-1)?.trim(), "one two three");
  o.h.close();
});

test("when the link is back the chat asks once more, also when no new piece comes", async () => {
  const o = opened(() => ({ turns: [row({ text: "one two " })] }));
  await o.shown();
  o.turns.reset();
  assert.equal(o.turns.turnsOf(T).length, 0);
  o.turns.linkBack();
  await o.shown();
  assert.equal(o.turns.turnsOf(T).length, 1);
  o.h.close();
});

test("a command that can move to the background stays marked whichever comes first, the live message or the whole answer; it goes when the command ends", async () => {
  const call = { phase: "call", id: "c1", name: "Bash", say: "Running a command", state: "running", at: 5, kind: "tool", cmd: true };
  const live = { t: "turn", turn: "trn_1", delta: { threadId: T, agentId: "agt_dex", kind: "steps", steps: [call] } };
  const whole = [{ turnId: "trn_1", agentId: "agt_dex", text: "", steps: [{ id: "c1", name: "terminal_run", say: "Running a command", state: "running", at: 5, kind: "tool", cmd: true }] }];
  for (const order of ["live", "whole"]) {
    const turns = createTurnStreams({ setTimer: () => 0, clearTimer: () => undefined });
    const seen: unknown[] = [];
    createLiveProvider({ ...fakeClient(), call: async () => ({ turns: [] }), turns }, {}, clock()).stream("session.turns", { thread: T }, {
      frame: (f) => {
        const x = f as { type: string; steps?: { cmd?: true; state: string }[] };
        if (x.type === "step") seen.push([x.steps?.[0]?.state, x.steps?.[0]?.cmd]);
      },
      state: () => undefined,
    });
    await tick();
    if (order === "live") for (const f of [frame({ kind: "start" }), live]) turns.onFrame(f);
    await tick();
    if (order === "live") assert.deepEqual(seen.at(-1), ["live", true], "from the live message alone");
    turns.seed(T, whole);
    if (order === "whole") turns.onFrame(live);
    await tick();
    assert.deepEqual(seen.at(-1), ["live", true], order);
    turns.onFrame({ ...live, delta: { ...live.delta, steps: [{ phase: "result", id: "c1", ok: true, say: "Ran a command", state: "done", at: 5, ms: 9, kind: "tool" }] } });
    await tick();
    assert.deepEqual(seen.at(-1), ["done", undefined], order);
  }
});
