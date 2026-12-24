// The simulated month's harness: a month runs with no real wait and no network; faults land on the clock; a stopped home keeps what it kept.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../../kernel/src/clock/index.ts";
import { DAY, HOUR, OWNER, Sim, sendTool } from "../src/sim/index.ts";
import type { Goal, Model } from "../src/sim/index.ts";

const search = { name: "web.search", effects: "read" as const, impl: () => ({ hits: 3 }) };

test("a 30 day Goal that wakes every hour runs in under two real seconds with the network cut", async () => {
  const sim = new Sim({ tools: [search] });
  const model: Model = (v) => (v.now - start >= 30 * DAY ? { done: true } : v.history.length === 0 || v.history.length * HOUR + start <= v.now ? { call: { cap: "web.search", input: { q: "x" } } } : { wait: HOUR });
  const start = sim.clock.now();
  const goal: Goal = { id: "run_month", owner: OWNER, model };
  const end = await Sim.offline(() => sim.run(goal));
  assert.equal(end.status, "done");
  assert.equal(sim.clock.now() - start, 30 * DAY);
  assert.equal(sim.historyOf(goal).length, 30 * 24);
  assert.ok(end.realMs < 2000, `took ${Math.round(end.realMs)} ms`);
});

test("an app that goes down at a time and comes back, an outside message and an order arrive on the clock", async () => {
  const sim = new Sim({ tools: [{ name: "crm.update", app: "crm", impl: () => ({ ok: true }) }] });
  const t = sim.clock.now();
  sim.faults.appDown("crm", t + 1 * HOUR, t + 3 * HOUR);
  sim.faults.outsideMessage(t + 2 * HOUR, "stranger@example.com", "hello");
  sim.faults.order(t + 2 * HOUR, "usr_olivia", "pause");
  const due = [0, 3 * HOUR];
  const goal: Goal = {
    id: "run_a",
    owner: OWNER,
    model: (v) => {
      const at = due[v.history.length];
      if (at === undefined) return v.now - t >= 4 * HOUR ? { done: true } : { wait: 4 * HOUR - (v.now - t) };
      return v.now - t >= at ? { call: { cap: "crm.update", key: `k${v.history.length}` } } : { wait: Math.min(HOUR / 2, at - (v.now - t)) };
    },
  };
  const seen: number[] = [];
  const m = goal.model;
  goal.model = (v) => (seen.push(v.inbox.length * 10 + v.orders.length), m(v));
  await sim.run(goal);
  assert.ok(seen.includes(11), "the message and the order were there at 02:00 in");
  assert.equal(sim.world.apps.get("crm")?.down, false);
  assert.ok(sim.historyOf(goal).every((e) => e.ok), "no call landed in the outage window");
});

test("a call that fails while an app is down is an entry with the error, not a thrown test", async () => {
  const sim = new Sim({ tools: [{ name: "crm.update", app: "crm", impl: () => ({ ok: true }) }] });
  sim.faults.appDown("crm", sim.clock.now());
  const goal: Goal = { id: "run_b", owner: OWNER, maxSteps: 3, model: () => ({ call: { cap: "crm.update", key: "k" } }) };
  await sim.run(goal);
  assert.equal(sim.historyOf(goal).length, 3);
  assert.ok(sim.historyOf(goal).every((e) => !e.ok && e.error));
});

test("the home stopping after a send: the repeat is refused as maybe done, so the send is not made twice", async () => {
  const sim = new Sim({ tools: [sendTool()], rules: { send: "run" } });
  sim.faults.homeStopsAt(3, "after-effect");
  const goal: Goal = { id: "run_c", owner: OWNER, model: (v) => (v.history.length >= 5 ? { done: true } : { call: { cap: "mail.send", input: { to: `p${v.history.length}` }, key: `m${v.history.length}` } }) };
  const first = await sim.run(goal);
  assert.equal(first.status, "stopped");
  assert.equal(sim.world.sent.length, 3, "three sends reached the world");
  assert.equal(sim.historyOf(goal).length, 2, "the ledger of the goal has two");
  sim.restart();
  const second = await sim.run(goal);
  assert.equal(second.status, "done");
  assert.deepEqual(sim.world.sent.map((s) => s.to), ["p0", "p1", "p2", "p3", "p4"], "p2 went out once, and its repeat was refused for a person to check");
});

test("a stop before the effect leaves nothing, and the restart finishes the work once", async () => {
  const sim = new Sim({ tools: [sendTool()], rules: { send: "run" } });
  sim.faults.homeStopsAt(3, "between");
  const goal: Goal = { id: "run_d", owner: OWNER, model: (v) => (v.history.length >= 5 ? { done: true } : { call: { cap: "mail.send", input: { to: `p${v.history.length}` }, key: `m${v.history.length}` } }) };
  assert.equal((await sim.run(goal)).status, "stopped");
  sim.restart();
  await sim.run(goal);
  assert.deepEqual(sim.world.sent.map((s) => s.to), ["p0", "p1", "p2", "p3", "p4"]);
});

test("the gate holds an agent's send by default and the harness records the Ask", async () => {
  const sim = new Sim({ tools: [sendTool()] });
  const goal: Goal = { id: "run_e", owner: OWNER, model: (v) => (v.history.length >= 1 ? { done: true } : { call: { cap: "mail.send", input: { to: "x" }, key: "k" } }) };
  await sim.run(goal);
  assert.equal(sim.world.sent.length, 0);
  assert.equal(sim.output.asks.length, 1);
  assert.equal(sim.historyOf(goal)[0]?.held, true);
});

test("several goals share the clock, and the earliest wake goes first", async () => {
  const sim = new Sim({ tools: [search] });
  const order: string[] = [];
  const t = sim.clock.now();
  const mk = (id: string, at: number): Goal => ({ id, owner: OWNER, model: (v) => (v.now - t < at ? { wait: at - (v.now - t) } : v.history.length ? { done: true } : (order.push(id), { call: { cap: "web.search" } })) });
  await sim.run(mk("b", 2 * HOUR), mk("a", HOUR), mk("c", 3 * HOUR));
  assert.deepEqual(order, ["a", "b", "c"]);
});

test("a given clock is the one used", async () => {
  const clock = createTestClock(5);
  const sim = new Sim({ clock, tools: [search] });
  assert.equal(sim.clock.now(), 5);
});
