// The sample provider: a copy of the data, watchers that follow actions, recorded streams on the clock, and the recorded turn.
import test from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../clock.ts";
import { createSampleProvider } from "./index.ts";
import type { SampleSet } from "./index.ts";

const tick = (): Promise<void> => new Promise((r) => setImmediate(r));

function samples(): SampleSet {
  let todos = ["a"];
  return {
    "todos.list": () => todos,
    "todos.add": (input, h) => {
      todos = [...todos, (input as { t: string }).t];
      h.invalidate();
      return { ok: true };
    },
    "who.am": { name: "Mira" },
    "stream:feed": ["one", "two", "three"],
  };
}

test("sample get returns a copy, so a surface cannot edit the sample", async () => {
  const p = createSampleProvider({ "who.am": { name: "Mira" } });
  const a = (await p.get("who.am")) as { name: string };
  a.name = "changed";
  assert.deepEqual(await p.get("who.am"), { name: "Mira" });
});

test("sample get of an unknown name rejects with the name", async () => {
  const p = createSampleProvider({});
  await assert.rejects(() => p.get("nope"), /no sample for nope/);
});

test("sample watch answers at once, then again after an action changes the sample, and stops when released", async () => {
  const p = createSampleProvider(samples());
  const seen: unknown[] = [];
  const off = p.watch("todos.list", undefined, (v) => seen.push(v));
  await tick();
  assert.deepEqual(seen, [["a"]]);
  await p.act("todos.add", { t: "b" });
  assert.deepEqual(seen, [["a"], ["a", "b"]]);
  off();
  await p.act("todos.add", { t: "c" });
  assert.equal(seen.length, 2);
});

test("a sample action with no answer is accepted, and every call is logged", async () => {
  const p = createSampleProvider({});
  assert.deepEqual(await p.act("thing.do", { x: 1 }), { ok: true });
  assert.deepEqual(p.calls(), [{ kind: "act", name: "thing.do", input: { x: 1 }, sample: true }]);
  assert.deepEqual(p.gaps(), []);
});

test("a sample stream plays its recorded frames on the clock and stops when closed", async () => {
  const clock = createTestClock();
  const p = createSampleProvider(samples(), clock);
  const frames: unknown[] = [];
  const states: string[] = [];
  const h = p.stream("feed", {}, { frame: (f) => frames.push(f), state: (s) => states.push(s) });
  await tick();
  clock.advance(0);
  assert.deepEqual(states, ["connecting", "open"]);
  clock.advance(250);
  assert.deepEqual(frames, ["one", "two"]);
  h.send({ hello: 1 });
  h.close();
  clock.advance(1000);
  assert.deepEqual(frames, ["one", "two"]);
  assert.equal(states.at(-1), "closed");
  assert.deepEqual(
    p
      .calls()
      .filter((c) => c.kind === "send")
      .map((c) => c.input),
    [{ hello: 1 }],
  );
});

test("the sample replays a recorded turn for session.turns", async () => {
  const clk = createTestClock();
  const sample = createSampleProvider({}, clk);
  const frames: { type: string; delta?: string; text?: string }[] = [];
  sample.stream("session.turns", { thread: "c" }, { frame: (f) => frames.push(f), state: () => undefined });
  await tick();
  clk.advance(5000);
  assert.equal(frames[0]!.type, "start");
  assert.equal(frames.at(-1)!.type, "end");
  assert.ok(frames.some((f) => f.type === "text" && (f.delta ?? "").length > 0));
});

test("a sample session.frames stream plays only the allowed kinds that were asked for, and is unavailable when none were", async () => {
  const clk = createTestClock();
  const p = createSampleProvider(
    { "stream:session.frames": [{ t: "hroster", people: 2 }, { t: "haudio" }, { t: "changed" }, { t: "hsig" }] },
    clk,
  );
  const got: unknown[] = [];
  const states: string[] = [];
  p.stream(
    "session.frames",
    { types: ["hroster", "hsig", "changed"] },
    { frame: (f) => got.push((f as { t: string }).t), state: (s) => states.push(s) },
  );
  await tick();
  clk.advance(1000);
  assert.deepEqual(got, ["hroster", "hsig"]);
  const none: string[] = [];
  p.stream("session.frames", { types: ["changed", "turn"] }, { frame: () => undefined, state: (s) => none.push(s) });
  assert.deepEqual(none, ["unavailable"]);
});
