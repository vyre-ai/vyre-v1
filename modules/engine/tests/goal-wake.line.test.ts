// A goal's wake-up that comes while its lead is busy waits in line and runs once the lead is free; an answered one leaves the line; the end of a turn names the goal wake-up the agent had last begun.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/harness.ts";
import { goalWakeOf } from "../handlers/goal-line.ts";
import { onGoalEvent } from "../handlers/goal-wake.ts";
import { scriptedProvider } from "../../../agent/src/turn-engine/scripted-session.ts";

const LEAD = "agt_lead",
  OWNER = "usr_owner",
  T = "thr_goal";

function scene() {
  const h = harness({ threads: [{ threadId: T, kind: "thread", starter: OWNER, agents: [{ agentId: LEAD, mode: "lead" }] }] });
  let release: () => void = () => undefined;
  const gate = new Promise<void>((r) => (release = r));
  const provider = scriptedProvider({ script: [{ type: "text", text: "Done." }, { type: "done" }] });
  const engine = h.runtime({
    openSession: async (spec) => {
      if (provider.specs.length === 0) {
        const s = await provider.openSession(spec);
        await gate;
        return s;
      }
      return provider.openSession(spec);
    },
  });
  const back: unknown[] = [];
  const host = {
    call: async (cap: string, input: unknown) =>
      cap === "goals.wake_claim" && (input as { back?: boolean }).back
        ? (back.push(input), { claimed: false })
        : cap === "goals.wake_claim"
        ? { claimed: true, threadId: T, leadAgentId: LEAD, owner: OWNER }
        : cap === "agents.outside.usable"
          ? { usable: true }
          : h.ctx.call(cap, input),
    now: () => h.clock.t,
    log: () => undefined,
  };
  const event = (name: string, payload: Record<string, unknown>) =>
    onGoalEvent(h.ctx, host, engine, { name, payload: { goalId: "gol_1", threadId: T, ...payload } });
  const line = () =>
    (h.ctx.db.all("SELECT about, state FROM engine_thread_queue WHERE about LIKE 'goal:%' ORDER BY qseq") as Array<{ about: string; state: string }>)
      .map((r) => `${r.about.slice(5)} ${r.state}`);
  return { h, engine, provider, release, event, line, back };
}
const until = async (yes: () => boolean): Promise<void> => {
  for (let i = 0; i < 2000 && !yes(); i++) await new Promise((r) => setImmediate(r));
  assert.ok(yes());
};

/** The lead is at work on the first wake-up (its session is held open). */
async function busy() {
  const s = scene();
  await s.event("goal.woken", { wakeId: "gwk_1", attempt: 1 });
  await until(() => s.engine.turns(T).some((t) => t.state === "running"));
  return s;
}

test("a wake-up for a busy lead waits in line and runs as its own turn when the lead is free", async () => {
  const s = await busy();
  await s.event("goal.woken", { wakeId: "gwk_2", attempt: 1 });
  assert.deepEqual(s.line(), ["gwk_1:1 running", "gwk_2:1 queued"]);
  assert.equal(goalWakeOf(s.h.ctx.db, T, LEAD), "gwk_1:1", "the one in line has not begun");
  s.release();
  await s.engine.idle(T);
  assert.deepEqual(s.line(), ["gwk_1:1 done", "gwk_2:1 done"]);
  assert.equal(s.provider.specs.length, 2);
  assert.equal(goalWakeOf(s.h.ctx.db, T, LEAD), "gwk_2:1");
  assert.equal(goalWakeOf(s.h.ctx.db, T, "agt_other"), undefined);
  assert.equal(goalWakeOf(s.h.ctx.db, T, LEAD, 1), "gwk_1:1", "a turn is named by its own row, also when a later one has begun");
});

test("a second try takes the place of the first one still in line", async () => {
  const s = await busy();
  await s.event("goal.woken", { wakeId: "gwk_2", attempt: 1 });
  await s.event("goal.woken", { wakeId: "gwk_2", attempt: 2 });
  assert.deepEqual(s.line(), ["gwk_1:1 running", "gwk_2:1 cancelled", "gwk_2:2 queued"]);
  s.release();
  await s.engine.idle(T);
  assert.equal(s.provider.specs.length, 2);
});

test("a wake-up that was answered leaves the line, one that runs is let finish, and another one stays", async () => {
  const s = await busy();
  await s.event("goal.woken", { wakeId: "gwk_2", attempt: 1 });
  await s.event("goal.woken", { wakeId: "gwk_20", attempt: 1 });
  await s.event("goal.reported", { wakeId: "gwk_1" });
  await s.event("goal.reported", {});
  assert.deepEqual(s.line(), ["gwk_1:1 running", "gwk_2:1 queued", "gwk_20:1 queued"]);
  await s.event("goal.reported", { wakeId: "gwk_2" });
  assert.deepEqual(s.line(), ["gwk_1:1 running", "gwk_2:1 cancelled", "gwk_20:1 queued"]);
  s.release();
  await s.engine.idle(T);
});

test("a paused goal takes its wake-ups out of the line", async () => {
  const s = await busy();
  await s.event("goal.woken", { wakeId: "gwk_2", attempt: 1 });
  await s.event("goal.status_changed", { from: "planning", to: "active" });
  assert.deepEqual(s.line(), ["gwk_1:1 running", "gwk_2:1 queued"]);
  await s.event("goal.status_changed", { from: "active", to: "paused" });
  assert.deepEqual(s.line(), ["gwk_1:1 running", "gwk_2:1 cancelled"]);
  assert.deepEqual(s.back, [{ goalId: "gol_1", wakeId: "gwk_2", attempt: 1, back: true }], "the goal hears that it never began, and nothing of the one that runs");
  s.release();
  await s.engine.idle(T);
  assert.equal(s.provider.specs.length, 1);
});

test("a goal that was stopped wakes nobody from the line", async () => {
  const s = await busy();
  await s.event("goal.woken", { wakeId: "gwk_2", attempt: 1 });
  await s.event("goal.status_changed", { from: "active", to: "stopped" });
  s.release();
  await s.engine.idle(T);
  assert.equal(s.provider.specs.length, 1);
});

test("another lead: the check-in of the old one leaves the line and is asked again; any other change leaves it", async () => {
  const s = await busy();
  await s.event("goal.woken", { wakeId: "gwk_2", attempt: 1 });
  await s.event("goal.updated", { fields: ["title"] });
  assert.deepEqual(s.line(), ["gwk_1:1 running", "gwk_2:1 queued"]);
  await s.event("goal.updated", { fields: ["lead"] });
  assert.deepEqual(s.line(), ["gwk_1:1 running", "gwk_2:1 cancelled"]);
  assert.deepEqual(s.back, [{ goalId: "gol_1", wakeId: "gwk_2", attempt: 1, back: true }]);
  s.release();
  await s.engine.idle(T);
});

test("the server stops while a wake-up waits in line: it is still there and runs after the start", async () => {
  const s = await busy();
  await s.event("goal.woken", { wakeId: "gwk_2", attempt: 1 });
  // a second engine on the same file, as after a kill: the first one never got to say anything
  const again = scriptedProvider({ script: [{ type: "text", text: "Done." }, { type: "done" }] });
  const engine = s.h.runtime({ openSession: again.openSession, holder: "host:next" });
  s.h.clock.t += 10 * 60_000;
  engine.openThread({ id: T, kind: "chat", starter: OWNER, agents: [{ id: LEAD, mode: "lead" }] });
  engine.recover(T);
  await engine.idle(T);
  assert.equal(s.line().at(-1), "gwk_2:1 done");
  assert.equal(goalWakeOf(s.h.ctx.db, T, LEAD), "gwk_2:1");
  s.release();
});
