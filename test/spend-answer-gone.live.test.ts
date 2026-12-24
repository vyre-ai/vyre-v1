// The question about a used-up limit does not leave a dead end: gone, put back or about a limit that was changed since, the next refused answer always points at a question that is really there.
import test from "node:test";
import assert from "node:assert/strict";
import { modelled, ok, pumped } from "./support/model-space.ts";
import { DOLLAR, spent } from "./support/limit-people.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";
import type { Task, Who } from "./support/model-space.ts";

process.env["VYRE_DEV_LICENSE"] = "1";
type Row = Record<string, unknown>;
const rowsOf = (d: Daemon, sql: string, ...a: unknown[]): Row[] => (d as unknown as { db: { all(sql: string, ...a: unknown[]): Row[] } }).db.all(sql, ...a);
const ended = (d: Daemon, threadId: string): Promise<Row> =>
  pumped(d, "the answer to end", async () => {
    const t = rowsOf(d, "SELECT state, error FROM engine_turns WHERE thread_id = ? ORDER BY started_at, qseq", threadId).at(-1);
    return t && !["queued", "running", "starting", "streaming", "waiting"].includes(String(t["state"])) ? t : null;
  });
const start = async (d: Daemon, who: Who, agent: string): Promise<string> => (await ok(d, who.token, "chat.start", { kind: "chat", agentIds: [agent] })).thread.threadId;
const write = async (d: Daemon, who: Who, agent: string, threadId: string): Promise<Row> => {
  await ok(d, who.token, "chat.post", { threadId, body: "Hello", mentions: [{ kind: "agent", id: agent }] });
  return ended(d, threadId);
};
const refusal = async (d: Daemon, who: Who, agent: string): Promise<string> => String((await write(d, who, agent, await start(d, who, agent)))["error"]);
const open = async (d: Daemon, who: Who): Promise<Task[]> =>
  (await ok(d, who.token, "tasks.list", { scope: "mine" })).tasks.filter((t) => /limit$/.test(t.title) && !["done", "canceled"].includes(t.state));
const make = async (d: Daemon, who: Who, name: string): Promise<string> => (await ok(d, who.token, "agents.create", { name, role: "Helps." }) as unknown as { agent: { agentId: string } }).agent.agentId;
const zero = (d: Daemon, owner: Who, agent: string): Promise<unknown> => ok(d, owner.token, "engine.spend.caps.set", { scope: "agent", scopeId: agent, caps: { turnsPerDay: 0 } });

const asked = async (d: Daemon, who: Who, agent: string): Promise<Task> => {
  assert.match(await refusal(d, who, agent), /Raise it in Needs you/);
  const cards = await open(d, who);
  assert.equal(cards.length, 1, "what the chat points at is there, once");
  return cards[0]!;
};
const noted = (d: Daemon, sql: string, n: number, what: string): Promise<unknown> => pumped(d, what, async () => (rowsOf(d, sql).length === n ? true : null));
const stop = async (d: Daemon, who: Who, taskId: string): Promise<void> => {
  await ok(d, who.token, "tasks.act", { taskId, action: "cannot" });
  await noted(d, "SELECT 1 FROM engine_limit_stop", 1, "the Stop to be noted");
};

test("an agent can not get the question deleted, put away, put off or renamed, and nobody is asked for a yes", { timeout: 300_000 }, async () =>
  modelled(async (d, owner, _lead, model) => {
    const used = await make(d, owner, "Used");
    const hand = await make(d, owner, "Hand");
    await zero(d, owner, used);
    const card = await asked(d, owner, used);
    for (const [name, more] of [["tasks_delete", {}], ["tasks_archive", { why: "old" }], ["tasks_snooze", { until: Date.now() + 86_400_000 }], ["tasks_update", { title: "Nothing to pay" }]] as const) {
      const threadId = await start(d, owner, hand);
      await ok(d, owner.token, "threads.set_mode", { threadId, mode: "auto" });
      model.script.push({ tool: { name: "tool_search", args: { query: name } } }, { tool: { name, args: { taskId: card.id, ...more } } }, { text: "Finished." });
      assert.equal((await write(d, owner, hand, threadId))["state"], "completed", name);
      assert.equal(model.script.length, 0, "the agent did try");
      assert.match(JSON.stringify(model.requests.at(-1)), /Only a person can answer this/, name);
      const held = (await ok(d, owner.token, "gate.holds.list", { states: ["held"] })) as unknown as { holds: unknown[] };
      assert.deepEqual(held.holds, [], name);
      assert.deepEqual((await open(d, owner)).map((t) => [t.id, t.title]), [[card.id, card.title]], name);
    }
  }),
);

for (const [away, back] of [["tasks.delete", "tasks.restore"], ["tasks.archive", "tasks.unarchive"]] as const)
  test(`${away}: the next refused answer asks again, and the first question still works when it is put back`, { timeout: 300_000 }, async () =>
    modelled(async (d, owner) => {
      const agent = await make(d, owner, "Used");
      await zero(d, owner, agent);
      const first = await asked(d, owner, agent);
      await ok(d, owner.token, away, { taskId: first.id });
      await noted(d, "SELECT 1 FROM engine_limit_asked WHERE gone = 1", 1, "that it is gone");
      const second = await asked(d, owner, agent);
      assert.notEqual(second.id, first.id);
      await ok(d, owner.token, back, { taskId: first.id });
      await noted(d, "SELECT 1 FROM engine_limit_asked WHERE gone = 0", 2, "that it is back");
      await ok(d, owner.token, "tasks.act", { taskId: first.id, action: "resolved" });
      await noted(d, "SELECT 1 FROM engine_raises", 1, "the raise");
      await pumped(d, "the other question to go", async () => ((await open(d, owner)).length === 0 ? true : null));
      assert.equal((await write(d, owner, agent, await start(d, owner, agent)))["state"], "completed");
    }),
  );

test("a question put back after the limit was raised is over: it goes again and raises nothing", { timeout: 300_000 }, async () =>
  modelled(async (d, owner) => {
    const agent = await make(d, owner, "Used");
    await zero(d, owner, agent);
    const first = await asked(d, owner, agent);
    await ok(d, owner.token, "tasks.delete", { taskId: first.id });
    await noted(d, "SELECT 1 FROM engine_limit_asked WHERE gone = 1", 1, "that it is gone");
    const second = await asked(d, owner, agent);
    await ok(d, owner.token, "tasks.act", { taskId: second.id, action: "resolved" });
    await noted(d, "SELECT 1 FROM engine_raises", 1, "the raise");
    await noted(d, "SELECT 1 FROM engine_limit_raise", 0, "every question of this limit to be over");
    await ok(d, owner.token, "tasks.restore", { taskId: first.id });
    await pumped(d, "the old question to go", async () => ((await open(d, owner)).length === 0 ? true : null));
    assert.equal(rowsOf(d, "SELECT 1 FROM engine_raises").length, 1);
  }),
);

test("a new limit after Stop is a new question", { timeout: 300_000 }, async () =>
  modelled(async (d, owner) => {
    const agent = await make(d, owner, "Used");
    await zero(d, owner, agent);
    await stop(d, owner, (await asked(d, owner, agent)).id);
    await ok(d, owner.token, "engine.spend.caps.set", { scope: "agent", scopeId: agent, caps: { turnsPerDay: 1 } });
    assert.equal((await write(d, owner, agent, await start(d, owner, agent)))["state"], "completed");
    await asked(d, owner, agent);
  }),
);

test("a new limit takes the open question about the old one away", { timeout: 300_000 }, async () =>
  modelled(async (d, owner) => {
    const agent = await make(d, owner, "Used");
    await zero(d, owner, agent);
    await asked(d, owner, agent);
    await ok(d, owner.token, "engine.spend.caps.set", { scope: "agent", scopeId: agent, caps: { turnsPerDay: 5 } });
    assert.deepEqual(await open(d, owner), []);
  }),
);

test("a new limit on the agent's own page after Stop is a new question too", { timeout: 300_000 }, async () =>
  modelled(async (d, owner) => {
    const agentId = await make(d, owner, "Used");
    const own = (dayCostMicros: number): Promise<unknown> => ok(d, owner.token, "agents.update", { agentId, patch: { limits: { dayCostMicros } } });
    await own(DOLLAR);
    spent(d, agentId, owner, 1.2);
    await stop(d, owner, (await asked(d, owner, agentId)).id);
    assert.match(await refusal(d, owner, agentId), /You pressed Stop/);
    await own(2 * DOLLAR);
    await noted(d, "SELECT 1 FROM engine_limit_stop", 0, "the new limit to be noted");
    spent(d, agentId, owner, 1);
    await asked(d, owner, agentId);
  }),
);
