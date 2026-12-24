// The computer sleeps while an agent is answering: the chat's hold runs out, but nobody took it, so the same server goes on. Another server that did take it keeps it.
import test from "node:test";
import assert from "node:assert/strict";
import { createTurnEngine, createMemoryLeases, createMemoryQueue, scriptedProvider } from "../src/turn-engine/index.ts";
import type { DriverEvent } from "../src/turn-engine/index.ts";
import { manualClock } from "../src/turn-engine/harness.ts";

const SLEEP = 2 * 60_000;
const ok: DriverEvent[] = [{ type: "text", text: "Done." }, { type: "done" }];

function world() {
  const clock = manualClock();
  const queue = createMemoryQueue();
  const leases = createMemoryLeases();
  const start = (holder: string, slow: boolean) => {
    const beats = new Set<() => void>();
    let go: () => void = () => undefined;
    const gate = new Promise<void>((r) => (go = r));
    let events = 0;
    const p = scriptedProvider({
      script: () => ok,
      beforeEvent: () => (slow && events++ === 0 ? gate : undefined),
    });
    const engine = createTurnEngine({
      holder,
      openSession: p.openSession,
      queue,
      leases,
      now: clock.now,
      schedule: (fn) => {
        beats.add(fn);
        return () => void beats.delete(fn);
      },
    });
    engine.openThread({ id: "T", kind: "chat", starter: "dana", agents: [{ id: "intake", mode: "lead" }] });
    const ends = (): string[] =>
      engine
        .events("T")
        .filter((e) => /^turn\.(completed|failed|cancelled)$/.test(e.type))
        .map((e) => e.type);
    const began = async (n: number): Promise<void> => {
      for (let i = 0; i < 5000 && (p.sessions.length < n || beats.size === 0); i++) await Promise.resolve();
      assert.equal(p.sessions.length, n, "the answer began");
    };
    return { engine, p, go: () => go(), beat: () => [...beats].forEach((b) => b()), ends, began };
  };
  return { clock, queue, leases, start };
}
const say = (e: ReturnType<ReturnType<typeof world>["start"]>["engine"], body: string): void =>
  void e.receive({ threadId: "T", author: { kind: "person", id: "dana" }, body });

for (const what of ["message", "routine"] as const)
  for (const first of ["the heartbeat", "the check for lost work"] as const)
    test(`a ${what} is still answered, once, when the computer slept during the answer and ${first} wakes first`, async () => {
      const w = world();
      const a = w.start("host:a", true);
      if (what === "message") say(a.engine, "Update the prices");
      else a.engine.wake("T", "intake", { about: "test", routine: true, from: "dana" });
      await a.began(1);
      w.clock.advance(SLEEP);
      if (first === "the heartbeat") a.beat();
      else assert.equal(a.engine.recover("T"), false, "its own running work is not lost work");
      a.beat();
      a.engine.recover("T");
      a.go();
      await a.engine.idle("T");
      assert.equal(a.p.sessions.length, 1, "it went on, it did not start again");
      assert.deepEqual(a.ends(), ["turn.completed"]);
      assert.equal(w.queue.list("T")[0]!.state, "done");
    });

for (const first of ["the check for lost work", "a new message"] as const)
  test(`another server answered and gave the chat back while this one slept, then ${first} comes: the old answer is not written`, async () => {
    const w = world();
    const a = w.start("host:a", true);
    say(a.engine, "Update the prices");
    await a.began(1);
    w.clock.advance(SLEEP);
    const b = w.start("host:b", false);
    assert.equal(b.engine.recover("T"), true);
    await b.engine.idle("T");
    assert.deepEqual(b.ends(), ["turn.completed"]);
    assert.equal(w.leases.get("T", w.clock.now()), null, "it gave the chat back");
    if (first === "a new message") say(a.engine, "And the dates");
    else a.engine.recover("T");
    for (let i = 0; i < 50; i++) await Promise.resolve();
    a.beat();
    a.go();
    await a.engine.idle("T");
    assert.equal(a.engine.turns("T")[0]?.error?.code, "lease_lost");
    assert.deepEqual(a.ends(), first === "a new message" ? ["turn.completed"] : [], "only the new message is answered here");
    assert.ok(
      w.queue.list("T").every((r) => r.state === "done"),
      "nothing is left over and nothing is called stopped",
    );
  });
