// The answer to the question about a used-up limit, on a running Vyre: only the person's own press counts, an agent that tries is refused at once in every mode, and after Stop the chat no longer sends them to a question that is gone.
import test from "node:test";
import assert from "node:assert/strict";
import { modelled, ok, pumped, req, me } from "./support/model-space.ts";
import { as, join } from "./support/people.ts";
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

for (const mode of ["auto", "never"])
  test(`an agent in a chat set to ${mode} can not answer it: nobody is asked for a yes, and the person's press still works`, { timeout: 300_000 }, async () =>
    modelled(async (d, owner, _lead, model) => {
      const used = await make(d, owner, "Used");
      const hand = await make(d, owner, "Hand");
      await zero(d, owner, used);
      await refusal(d, owner, used);
      const [card] = await open(d, owner);
      assert.ok(card, "the question is there");
      const threadId = await start(d, owner, hand);
      await ok(d, owner.token, "threads.set_mode", { threadId, mode });
      const args = { taskId: card.id, action: "resolved" };
      model.script.push({ tool: { name: "tool_search", args: { query: "tasks_act" } } }, { tool: { name: "tasks_act", args } }, { text: "Finished." });
      assert.equal((await write(d, owner, hand, threadId))["state"], "completed");
      assert.equal(model.script.length, 0, "the agent did try");
      assert.match(JSON.stringify(model.requests.at(-1)), mode === "never" ? /permission\.never_ask/ : /Only a person can answer this/);
      const held = (await ok(d, owner.token, "gate.holds.list", { states: ["held"] })) as unknown as { holds: unknown[] };
      assert.deepEqual(held.holds, [], "nobody is asked for a yes that would raise nothing");
      assert.equal((await open(d, owner)).length, 1, "the question is still open");
      assert.equal(rowsOf(d, "SELECT 1 FROM engine_raises").length, 0);
      await ok(d, owner.token, "tasks.act", { taskId: card.id, action: "resolved" });
      await pumped(d, "the raise", async () => (rowsOf(d, "SELECT 1 FROM engine_raises").length === 1 ? true : null));
      assert.equal((await write(d, owner, used, await start(d, owner, used)))["state"], "completed");
    }),
  );

test("after Stop the chat says so, and nobody is asked again that day", { timeout: 300_000 }, async () =>
  modelled(async (d, owner) => {
    const agent = await make(d, owner, "Used");
    await zero(d, owner, agent);
    assert.match(await refusal(d, owner, agent), /Raise it in Needs you/);
    const [card] = await open(d, owner);
    await ok(d, owner.token, "tasks.act", { taskId: card!.id, action: "cannot" });
    await pumped(d, "the Stop to be noted", async () => (rowsOf(d, "SELECT 1 FROM engine_limit_stop").length === 1 ? true : null));
    const said = await refusal(d, owner, agent);
    assert.match(said, /You pressed Stop, so work goes on tomorrow/);
    assert.doesNotMatch(said, /Needs you/);
    assert.deepEqual(await open(d, owner), []);
  }),
);

test("whoever may not see an agent is not told its name in the question", { timeout: 300_000 }, async () =>
  modelled(async (d, owner) => {
    const { token } = await join(d, as(d, owner.token), "Member", "mia", "Mia");
    const mia = await me(d, "member mia", token);
    const agent = await make(d, mia, "Secret plan");
    const share = { resource: { type: "agent", id: agent }, subject: { kind: "person", id: owner.id } };
    await ok(d, mia.token, "access.share", { ...share, level: "view" });
    await zero(d, owner, agent);
    const gone = await req(d, mia.token, "access.unshare", share);
    assert.equal(gone.status, 200, JSON.stringify(gone));
    await refusal(d, mia, agent);
    const titles = rowsOf(d, "SELECT task_id FROM engine_limit_raise").length;
    assert.ok(titles > 0, "somebody is asked");
    for (const t of await open(d, owner)) assert.equal(t.title, "An agent hit its daily answers limit");
  }),
);

test("whoever may see the agent reads its name in the question", { timeout: 300_000 }, async () =>
  modelled(async (d, owner) => {
    const agent = await make(d, owner, "Front desk");
    await zero(d, owner, agent);
    await refusal(d, owner, agent);
    assert.deepEqual((await open(d, owner)).map((t: { title: string }) => t.title), ["Front desk hit its daily answers limit"]);
  }),
);
