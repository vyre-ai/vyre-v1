import test from "node:test";
import assert from "node:assert/strict";
import { brake, FREE_WAKES, type BrakeRow } from "../src/turn-engine/brake.ts";
import { createTurnEngine, createMemoryLeases, createMemoryQueue, scriptedProvider } from "../src/turn-engine/index.ts";
import { manualClock } from "../src/turn-engine/harness.ts";

const MIN = 60_000;
const wake = (about: string, at: number, heldUntil?: number): BrakeRow => ({ kind: "wake", agentId: "a", about, enqueuedAt: at, ...(heldUntil ? { heldUntil } : {}) });

/** The same thing asked for over and over, each new ask made the moment the last one could run. */
function loop(n: number, about = "goal:1"): string[] {
  const rows: BrakeRow[] = [];
  const said: string[] = [];
  let at = 0;
  for (let i = 0; i < n; i++) {
    const b = brake(rows, "a", about, at);
    said.push(b.run === "after" ? `${b.ms / MIN}m` : b.run === "stop" && b.first ? "stop, tell" : b.run);
    const due = b.run === "after" ? at + b.ms : undefined;
    rows.push(wake(about, at, due));
    at = (due ?? at) + 1000;
  }
  return said;
}

test("the same thing again and again waits longer each time, then stops and stays stopped", () => {
  assert.deepEqual(loop(9), ["now", "now", "now", "1m", "5m", "15m", "stop, tell", "stop", "stop"]);
});

test("something new, a message, or another agent is never slowed", () => {
  const rows = [1, 2, 3, 4, 5, 6].map((i) => wake("goal:1", i));
  assert.equal(brake(rows, "a", "goal:2", 10).run, "now");
  assert.equal(brake(rows, "b", "goal:1", 10).run, "now");
  const written: BrakeRow[] = [...rows, { kind: "message", agentId: "a", enqueuedAt: 7 }];
  assert.equal(brake(written, "a", "goal:1", 10).run, "now");
});

test("two things asked for in turn are each counted", () => {
  const rows = Array.from({ length: FREE_WAKES * 2 }, (_, i) => wake(i % 2 ? "x" : "y", i));
  assert.equal(brake(rows, "a", "x", 10).run, "after");
});

test("tries far apart are not a loop", () => {
  const rows = [wake("t", 0), wake("t", 2 * 60 * MIN), wake("t", 4 * 60 * MIN)];
  assert.equal(brake(rows, "a", "t", 6 * 60 * MIN).run, "now");
});

/** An engine whose agent only answers, woken again and again for one thing; `restart` gives a new engine on the same saved queue. */
function world(mode?: "on") {
  const clock = manualClock();
  const queue = createMemoryQueue();
  const leases = createMemoryLeases();
  const p = scriptedProvider({ script: () => [{ type: "text", text: "Done." }, { type: "done" }] });
  const start = () => {
    const engine = createTurnEngine({ holder: "host:a", openSession: p.openSession, queue, leases, now: clock.now, ...(mode ? { brake: mode } : {}) });
    engine.openThread({ id: "T", kind: "chat", starter: "dana", agents: [{ id: "intake", mode: "lead" }] });
    return engine;
  };
  const ask = async (engine: ReturnType<typeof start>, n: number): Promise<void> => {
    for (let i = 0; i < n; i++) {
      engine.wake("T", "intake", { about: "task:1", from: "dana" });
      await engine.idle("T");
      clock.advance(1000);
    }
  };
  return { clock, queue, p, start, ask };
}
const braked = (engine: { events(id: string): { type: string }[] }) => engine.events("T").filter((e) => e.type === "wake.braked") as unknown as { run: string; applied: boolean }[];

test("while it only counts, every wake still runs and the repeats are reported", async () => {
  const w = world();
  const engine = w.start();
  await w.ask(engine, 8);
  assert.equal(w.p.sessions.length, 8);
  assert.deepEqual(braked(engine).map((e) => [e.run, e.applied]), [["after", false], ["after", false], ["after", false], ["stop", false], ["stop", false]]);
});

test("switched on, the fourth ask waits its minute, and a restart does not forget the count", async () => {
  const w = world("on");
  const first = w.start();
  await w.ask(first, FREE_WAKES + 1);
  assert.equal(w.p.sessions.length, FREE_WAKES);
  w.clock.advance(60_000);
  const second = w.start();
  second.kick("T");
  await second.idle("T");
  assert.equal(w.p.sessions.length, FREE_WAKES + 1);
  await w.ask(second, 1);
  assert.equal(w.p.sessions.length, FREE_WAKES + 1, "the next one waits five minutes");
});

test("switched on, after the last pause the next ask never runs", async () => {
  const w = world("on");
  const engine = w.start();
  for (let i = 0; i < 9; i++) {
    await w.ask(engine, 1);
    w.clock.advance(20 * 60_000);
    engine.kick("T");
    await engine.idle("T");
  }
  assert.equal(w.p.sessions.length, 6);
  assert.deepEqual(w.queue.list("T").map((r) => r.state), ["done", "done", "done", "done", "done", "done", "cancelled", "cancelled", "cancelled"]);
});

test("Carry on after a stop wakes the agent once more and the count starts over; a second press does nothing", async () => {
  const w = world("on");
  const engine = w.start();
  for (let i = 0; i < 9; i++) {
    await w.ask(engine, 1);
    w.clock.advance(20 * 60_000);
    engine.kick("T");
    await engine.idle("T");
  }
  const told = (braked(engine) as unknown as { first?: boolean; qseq: number }[]).filter((e) => e.first);
  assert.equal(told.length, 1);
  assert.notEqual(engine.carryOn("T", told[0]!.qseq), null);
  await engine.idle("T");
  assert.equal(w.p.sessions.length, 7);
  assert.equal(engine.carryOn("T", told[0]!.qseq), null);
  await w.ask(engine, 2);
  assert.equal(w.p.sessions.length, 9, "the count started over");
});

test("a wake that only waited for its turn at a budget is not counted: nothing was asked of the AI, so it is no loop", async () => {
  const clock = manualClock();
  let busy = true;
  const p = scriptedProvider({ script: () => (busy ? [{ type: "error", code: "engine.goal_budget_busy", message: "other work holds the budget" }] : [{ type: "text", text: "Done." }, { type: "done" }]) });
  const queue = createMemoryQueue();
  const engine = createTurnEngine({ holder: "host:a", openSession: p.openSession, queue, leases: createMemoryLeases(), now: clock.now, brake: "on" });
  engine.openThread({ id: "T", kind: "chat", starter: "dana", agents: [{ id: "intake", mode: "lead" }] });
  // a goal asks again every half minute for as long as other work holds its budget, on its own clock
  const ask = async (): Promise<void> => { engine.wake("T", "intake", { about: "goal:1", from: "dana", ownClock: true }); await engine.idle("T"); clock.advance(30_000); };
  for (let i = 0; i < 10; i++) await ask();
  assert.deepEqual(braked(engine), []);
  assert.deepEqual(queue.list("T").filter((r) => r.state === "cancelled"), [], "no ask is thrown away unrun: a busy budget is not the agent failing");
  busy = false;
  await ask();
  assert.equal(p.sessions.length > 0, true);
  assert.equal(engine.events("T").filter((e) => e.type === "turn.completed").length, 1, "the work runs as soon as the budget is free");
});
