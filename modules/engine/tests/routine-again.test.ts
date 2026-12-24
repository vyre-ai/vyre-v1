// A server that stops before an agent has done anything for its routine: the next server starts the routine again, once, and the agent is told the same instruction again.
import test from "node:test";
import assert from "node:assert/strict";
import { createTurnEngine, scriptedProvider } from "../../../agent/src/turn-engine/index.ts";
import type { DriverEvent } from "../../../agent/src/turn-engine/index.ts";
import { manualClock } from "../../../agent/src/turn-engine/harness.ts";
import { bindHeldNotes, queueHeldNote, withHeldNotes } from "../held-notes.ts";
import { harness } from "../fixtures/harness.ts";
import { sqlLeases, sqlQueue } from "../projections.ts";

const MIN = 60_000;
const TOLD = "Your routine is due now: send the weekly numbers.";
const DONE: DriverEvent[] = [{ type: "text", text: "Sent." }, { type: "done" }];

/** One database, and as many servers as the test starts on it. A server with `dies` never says a word after the event with that number. */
function world() {
  const h = harness();
  const clock = manualClock();
  const start = (holder: string, script: DriverEvent[], dies?: number) => {
    bindHeldNotes(h.db, clock.now);
    let n = 0;
    const p = scriptedProvider({
      script: () => script,
      beforeEvent: () => (dies !== undefined && ++n > dies ? new Promise<void>(() => {}) : undefined),
    });
    const engine = createTurnEngine({
      holder,
      openSession: withHeldNotes(p.openSession),
      queue: sqlQueue(h.db, clock.now),
      leases: sqlLeases(h.db),
      now: clock.now,
      callTool: async () => ({ ok: true, content: {} }),
    });
    engine.openThread({ id: "T", kind: "chat", starter: "usr_dana", agents: [{ id: "agt_a", mode: "lead" }] });
    return {
      engine,
      told: () => p.sessions.flatMap((s) => s.inputs.map((i) => (i as { notice?: string }).notice)),
      until: async (ready: () => boolean) => {
        for (let i = 0; i < 5000 && !ready(); i++) await Promise.resolve();
        assert.ok(ready(), "the server got that far");
      },
      ends: () => engine.events("T").filter((e) => /^turn\.(completed|failed|cancelled)$/.test(e.type)).map((e) => e.type),
      row: () => sqlQueue(h.db, clock.now).list("T")[0]!,
    };
  };
  const routine = (s: ReturnType<typeof start>): void => {
    queueHeldNote("T", "agt_a", TOLD);
    s.engine.wake("T", "agt_a", { about: "test", routine: true, from: "usr_dana" });
  };
  const later = async (s: ReturnType<typeof start>): Promise<void> => {
    clock.advance(MIN);
    s.engine.recover("T");
    await s.engine.idle("T");
  };
  return { start, routine, later };
}

test("the server stops before the agent did anything: the routine runs again, once, with its instruction", async () => {
  const w = world();
  try {
    const a = w.start("host:a", DONE, 0);
    w.routine(a);
    await a.until(() => a.told().length === 1);
    assert.deepEqual(a.told(), [TOLD]);
    const b = w.start("host:b", DONE);
    await w.later(b);
    assert.deepEqual(b.told(), [TOLD], "told the same again");
    assert.deepEqual(b.ends(), ["turn.completed"], "and one end");
    const c = w.start("host:c", DONE);
    await w.later(c);
    assert.deepEqual(c.told(), [], "not a third time");
  } finally {
    bindHeldNotes(null);
  }
});

test("two servers stop one after the other: the third still tells the agent what the routine is", async () => {
  const w = world();
  try {
    const a = w.start("host:a", DONE, 0);
    w.routine(a);
    await a.until(() => a.told().length === 1);
    const b = w.start("host:b", DONE, 0);
    // not awaited: this server stops too
    void w.later(b);
    await b.until(() => b.told().length === 1);
    const c = w.start("host:c", DONE);
    await w.later(c);
    assert.deepEqual(c.told(), [TOLD]);
  } finally {
    bindHeldNotes(null);
  }
});

test("the agent had already used a tool: the routine is not run again, and the next message is not given its instruction", async () => {
  const w = world();
  try {
    const a = w.start("host:a", [{ type: "tool_call", id: "c1", name: "send_email", input: {} }, ...DONE], 1);
    w.routine(a);
    await a.until(() => a.row().touched === true);
    const b = w.start("host:b", DONE);
    await w.later(b);
    assert.deepEqual(b.ends(), ["turn.failed"]);
    assert.deepEqual(b.told(), []);
    b.engine.receive({ threadId: "T", author: { kind: "person", id: "usr_dana" }, body: "Hello" } as never);
    await b.engine.idle("T");
    assert.deepEqual(b.told(), [undefined], "a message is only a message");
  } finally {
    bindHeldNotes(null);
  }
});

test("a routine that ended leaves nothing for the next message", async () => {
  const w = world();
  try {
    const a = w.start("host:a", DONE);
    w.routine(a);
    await a.engine.idle("T");
    a.engine.receive({ threadId: "T", author: { kind: "person", id: "usr_dana" }, body: "Hello" } as never);
    await a.engine.idle("T");
    assert.deepEqual(a.told(), [TOLD, undefined]);
  } finally {
    bindHeldNotes(null);
  }
});
