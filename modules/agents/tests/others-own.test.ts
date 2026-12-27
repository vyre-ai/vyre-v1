// Whose own an agent is, as the chat and the engine ask it before anybody chooses what it answers with (lib/others-own.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { handlers, hostCalls } from "../impl.ts";
import { DANA, MAYA, harness } from "../fixtures/harness.ts";
import { isOthersOwn } from "../../../lib/others-own.ts";

test("an Assistant and an outside agent are their person's own, also in Trash; any other agent is nobody's own", async () => {
  const hn = harness();
  const create = handlers["agents.create"] as unknown as (ctx: object, i: object) => Promise<{ agent: { agentId: string } }>;
  const id = (await create(hn.ctx, { name: "Pip", role: "Help.", idempotencyKey: "o1" })).agent.agentId;
  const other = (await create(hn.ctx, { name: "Ledger", role: "Help.", idempotencyKey: "o2" })).agent.agentId;
  const ask = (ctx: object, agentId = id) => hostCalls["agents.others_own"](ctx as never, { agentId }).othersOwn;
  const AGENT = { kind: "agent", id: other } as never;
  assert.equal(ask(hn.person(MAYA)), false, "a teammate is nobody's own");
  for (const set of ["kind = 'assistant'", "kind = 'agent', runtime = 'outside'", "deletedAt = 5"]) {
    hn.ctx.db.run(`UPDATE agents_agent SET ${set} WHERE id = ?`, id);
    assert.equal(ask(hn.person(MAYA)), true, `a colleague: ${set}`);
    assert.equal(ask(hn.as(AGENT, MAYA)), true, `an agent working for a colleague: ${set}`);
    assert.equal(ask(hn.as(AGENT)), true, `an agent working for nobody: ${set}`);
    assert.equal(ask(hn.person(DANA)), false, `its person: ${set}`);
    assert.equal(ask(hn.as(AGENT, DANA)), false, `an agent working for its person: ${set}`);
  }
  assert.equal(ask(hn.person(MAYA), "agt_none"), false);
});

test("whose it is, is said to the server itself and to nobody else", async () => {
  const hn = harness();
  const create = handlers["agents.create"] as unknown as (ctx: object, i: object) => Promise<{ agent: { agentId: string } }>;
  const make = async (name: string): Promise<string> => (await create(hn.ctx, { name, role: "Help.", idempotencyKey: name })).agent.agentId;
  const [id, everybodys] = [await make("Pip"), await make("Desk")];
  hn.ctx.db.run("UPDATE agents_agent SET kind = ? WHERE id = ?", "assistant", id);
  const owner = (ctx: object, agentId = id) => hostCalls["agents.others_own"](ctx as never, { agentId }).owner;
  const HOST = hn.as({ kind: "service", id: "svc_host" } as never);
  assert.equal(owner(HOST), DANA);
  assert.equal(owner(HOST, everybodys), undefined, "an agent for everybody is nobody's own");
  assert.equal(owner(HOST, "agt_none"), undefined);
  assert.equal(owner(hn.person(MAYA)), undefined);
  assert.equal(owner(hn.person(DANA)), undefined);
  assert.equal(owner(hn.as({ kind: "agent", id: "agt_x" } as never, MAYA)), undefined);
});

test("a question that is not answered with a plain no keeps the caller out", async () => {
  const maya = { kind: "person", id: MAYA };
  for (const answer of [undefined, {}, { othersOwn: true }, { othersOwn: "false" }])
    assert.equal(await isOthersOwn({ principal: maya, call: async () => answer }, "agt_x"), true, JSON.stringify(answer));
  assert.equal(await isOthersOwn({ principal: maya }, "agt_x"), true, "nobody to ask");
  await assert.rejects(isOthersOwn({ principal: maya, call: async () => Promise.reject(new Error("down")) }, "agt_x"), /down/);
  assert.equal(await isOthersOwn({ principal: maya, call: async () => ({ othersOwn: false }) }, "agt_x"), false);
  assert.equal(await isOthersOwn({ principal: { kind: "service", id: "svc_engine" } }, "agt_x"), false, "the server's own work");
});
