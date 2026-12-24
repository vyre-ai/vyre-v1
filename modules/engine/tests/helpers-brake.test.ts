import test from "node:test";
import assert from "node:assert/strict";
import { createTurnEngine, createMemoryLeases, createMemoryQueue, scriptedProvider } from "../../../agent/src/turn-engine/index.ts";
import { manualClock } from "../../../agent/src/turn-engine/harness.ts";
import { createBackground, helpersWake } from "../background.ts";

test("an agent woken by its helpers again and again, with nobody writing, is slowed and then stopped", async () => {
  const clock = manualClock();
  const queue = createMemoryQueue();
  const p = scriptedProvider({ script: () => [{ type: "text", text: "Sending more helpers." }, { type: "done" }] });
  const engine = createTurnEngine({ holder: "host:a", openSession: p.openSession, queue, leases: createMemoryLeases(), now: clock.now, brake: "on" });
  engine.openThread({ id: "T", kind: "chat", starter: "dana", agents: [{ id: "intake", mode: "lead" }] });
  const helpersEnded = helpersWake(engine);
  for (let round = 0; round < 9; round++) {
    helpersEnded("T", "intake", "dana", false);
    await engine.idle("T");
    clock.advance(20 * 60_000);
    engine.kick("T");
    await engine.idle("T");
  }
  assert.equal(p.sessions.length, 6);
});

test("rounds in which helpers bring something back are real work: not slowed, and stopped only after twenty five in a row", async () => {
  const clock = manualClock();
  const p = scriptedProvider({ script: () => [{ type: "text", text: "Sending more helpers." }, { type: "done" }] });
  const engine = createTurnEngine({ holder: "host:a", openSession: p.openSession, queue: createMemoryQueue(), leases: createMemoryLeases(), now: clock.now, brake: "on" });
  engine.openThread({ id: "T", kind: "chat", starter: "dana", agents: [{ id: "intake", mode: "lead" }] });
  const helpersEnded = helpersWake(engine);
  for (let round = 0; round < 30; round++) {
    helpersEnded("T", "intake", "dana", true);
    await engine.idle("T");
    clock.advance(60_000);
  }
  assert.equal(p.sessions.length, 25);
});

test("the wake says whether the helpers brought anything: words from one that ended well count, a failed or silent one does not", () => {
  const said: boolean[] = [];
  const hooks = createBackground({ db: { run: () => undefined, all: () => [] } as never, now: () => 0, wake: (_t, _a, _u, brought) => void said.push(brought) })(
    { threadId: "T", agent: { id: "intake" }, asker: "dana" } as never,
    () => null,
  );
  const end = (ok: boolean, text?: string): void => hooks.task({ state: "end", id: "c1", taskId: "", ok, ...(text ? { text } : {}) });
  end(true, "three leads found");
  hooks.done();
  end(false, "it broke");
  end(true);
  hooks.done();
  assert.deepEqual(said, [true, false]);
});
