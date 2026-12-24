// What counts as "Stop" on the question about a used-up limit, and how long it counts: only a person's own Stop, only for the limit it was about. Each person who may raise the limit has a question of their own.
import test from "node:test";
import assert from "node:assert/strict";
import { consumers } from "../impl.ts";
import { agentGate, forgetAdmitted } from "../handlers/spend-gate.ts";
import { capsSet, limitCard, setLimits } from "../handlers/spend.ts";
import { cardGone, raisedByCard } from "../handlers/spend-card.ts";
import { bindEngine } from "../projections.ts";
import type { EngineCtx } from "../projections.ts";
import { harness } from "../fixtures/harness.ts";

const DANA = "usr_dana";
const EVE = "usr_eve";
const AGENT = "agt_a";
const RAISE = /Raise it in Needs you/;
const STOPPED = /You pressed Stop/;

function world() {
  forgetAdmitted();
  const h = harness();
  bindEngine({ turns: () => [] } as never);
  const asked: string[] = [];
  const server = {
    ...h.server,
    call: async (cap: string, input: unknown) => {
      if (cap === "agents.line") return { line: [] };
      if (cap === "access.deciders") return { people: [DANA, EVE] };
      if (cap === "settings.get") return { row: { value: 0 } };
      if (cap === "tasks.withdraw") return {};
      if (cap !== "tasks.create") throw new Error(`unexpected ${cap}`);
      asked.push((input as { assigned: { id: string } }).assigned.id);
      return { task: { id: `tsk_${asked.length}` } };
    },
  } as unknown as EngineCtx;
  let turn = 0;
  const line = async (asker = DANA): Promise<string> => (await agentGate(server, { agentId: AGENT, threadId: "thr_1", asker, turnId: `trn_${++turn}` })).line ?? "";
  const moved = (taskId: string, to: string, movedBy: object) => consumers["engine.limit_stopped"].run(server, { payload: { taskId, to, movedBy } } as never);
  capsSet(h.ctx, { scope: "agent", scopeId: AGENT, caps: { turnsPerDay: 0 } });
  return { server, asked, line, moved };
}

test("only a person's own Stop counts as Stop", async () => {
  const w = world();
  assert.match(await w.line(), RAISE);
  const person = { id: DANA, kind: "person" };
  for (const [to, by] of [["in_progress", person], ["done", person], ["canceled", { id: AGENT, kind: "agent", actingFor: DANA }], ["canceled", { id: "engine", kind: "service" }], ["canceled", {}]] as const) {
    assert.deepEqual(await w.moved("tsk_1", to, by), [], `${to} ${JSON.stringify(by)}`);
    assert.match(await w.line(), RAISE, `${to} ${JSON.stringify(by)}`);
  }
  assert.deepEqual(await w.moved("tsk_1", "canceled", person), ["tsk_1"]);
  assert.match(await w.line(), STOPPED);
  assert.deepEqual(w.asked, [DANA], "nobody is asked again after Stop");
});

test("a Stop is about the limit of that moment: a new limit is a new question", async () => {
  const w = world();
  await w.line();
  await w.moved("tsk_1", "canceled", { id: DANA, kind: "person" });
  assert.match(await w.line(), STOPPED);
  await setLimits(w.server, { scope: "agent", scopeId: AGENT, caps: { turnsPerDay: 0, dayMicros: 5 } });
  assert.match(await w.line(), STOPPED, "another limit changed, not this one");
  await setLimits(w.server, { scope: "agent", scopeId: AGENT, caps: { turnsPerDay: 1 } });
  await w.line();
  await setLimits(w.server, { scope: "agent", scopeId: AGENT, caps: { turnsPerDay: 0 } });
  assert.match(await w.line(), RAISE);
  assert.deepEqual(w.asked, [DANA, DANA]);
});

test("the second person who may raise it gets a question of their own, once", async () => {
  const w = world();
  assert.match(await w.line(DANA), RAISE);
  assert.match(await w.line(EVE), RAISE);
  await w.line(EVE);
  await w.line(DANA);
  assert.deepEqual(w.asked, [DANA, EVE]);
});

test("news of a changed limit that comes late leaves the question about the new limit alone", async () => {
  const w = world();
  const hit = { scope: "agent", scopeId: AGENT, limit: "day", used: 5, cap: 5, own: true, askWho: DANA } as const;
  const ask = (at: number) => limitCard(w.server, hit, { agentId: AGENT, threadId: "thr_1", asker: DANA }, at);
  const news = (at: number, fields = ["limits"]) => consumers["engine.own_limit_changed"].run(w.server, { at, payload: { agentId: AGENT, fields } } as never);
  const now = w.server.now();
  await ask(now);
  await news(now - 1);
  await news(now + 1, ["name"]);
  await ask(now + 2);
  assert.equal(w.asked.length, 1, "still the same question");
  await news(now + 3);
  await ask(now + 4);
  assert.equal(w.asked.length, 2, "a limit changed after it was asked is a new question");
});

test("after one person pressed Stop and the other deleted theirs, only the other is asked again", async () => {
  const w = world();
  await w.line("usr_sam"); // may not raise it, so both who may are asked
  assert.deepEqual(w.asked, [DANA, EVE]);
  await w.moved("tsk_2", "canceled", { id: EVE, kind: "person" });
  assert.equal(cardGone(w.server, "tsk_1"), true);
  await w.line("usr_sam");
  assert.deepEqual(w.asked, [DANA, EVE, DANA]);
});

test("the same press that arrives twice at the same moment raises once", async () => {
  const w = world();
  await w.line();
  const press = () => raisedByCard(w.server, "tsk_1", { id: DANA, kind: "person" });
  const raises = (await Promise.all([press(), press()])).filter((r) => r !== undefined);
  assert.equal(raises.length, 1);
});
