// The door changes the id of a chat or run that keeps the caller out to one that nothing has. Here for every action of the registry: wherever an input takes a chat or a run, no id of a closed one is left in it.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { JsonSchema } from "../../packages/contracts/src/types.ts";
import { hideUnseen, mayNameNothing, mapIds } from "../src/gateway/unseen-ids.ts";

const registry = JSON.parse(readFileSync(new URL("../../generated/registry.json", import.meta.url), "utf8")) as {
  capabilities: { name: string; input: JsonSchema; examples: { input: unknown }[] }[];
  $defs: Record<string, JsonSchema>;
};
const THR = `thr_${"a".repeat(32)}`;
const RUN = "run_aaaaaaaaaaaaaa";
const TSK = `tsk_${"a".repeat(32)}`;
const AGT = `agt_${"a".repeat(32)}`;
const chat: JsonSchema = { type: "object", properties: { threadId: { type: "string", pattern: "^thr_[a-z0-9]+$" }, body: { type: "string" }, data: { description: "Any JSON value" } } };

test("in every example of every action, the ids of closed chats, runs and agents are found where an input takes one", () => {
  const missed: string[] = [];
  let found = 0;
  for (const c of registry.capabilities)
    for (const e of c.examples) {
      const seen = new Set<string>();
      mapIds(c.input, e.input, (n) => (seen.add(n.id), n.id), registry.$defs);
      found += seen.size;
      // the examples are made from the schemas, so an id in one stands where the action takes one
      for (const [id] of JSON.stringify(e.input).matchAll(/(?<=")(thr|run|trn|msg|agt|tsk|chn|aut)_[a-z0-9]+(?=")/g)) if (!seen.has(id)) missed.push(`${c.name}: ${id}`);
    }
  assert.deepEqual(missed, []);
  assert.ok(found > 200, `only ${found} found`);
});

test("a closed id is changed, the caller reads the one they gave, and the next call gets another one", async () => {
  const input = { threadId: THR, body: `about ${THR}`, data: { threadId: THR } };
  const one = (await hideUnseen(chat, input, async () => "shut"))!;
  const got = one.input as typeof input;
  assert.match(got.threadId, /^thr_[a-z0-9]{32}$/);
  assert.notEqual(got.threadId, THR);
  assert.deepEqual([got.body, got.data], [input.body, input.data], "words and open data stay as they were written");
  assert.deepEqual(one.back({ message: `No ${got.threadId}`, details: [{ id: got.threadId }] }), { message: `No ${THR}`, details: [{ id: THR }] });
  const two = (await hideUnseen(chat, input, async () => "shut"))!.input as typeof input;
  assert.notEqual(two.threadId, got.threadId);
});

test("an open id, and an input that names no chat or run, go on as they came", async () => {
  assert.equal(await hideUnseen(chat, { threadId: THR }, async () => "open"), null);
  assert.equal(await hideUnseen(chat, { body: "hello" }, async () => assert.fail("nothing was named, so nobody is asked")), null);
});

test("an id that nothing has stays as it is and is named, so a change can be refused; only what takes away may name nothing", async () => {
  const got = (await hideUnseen(chat, { threadId: THR }, async () => "gone"))!;
  assert.deepEqual([got.input, got.gone], [{ threadId: THR }, [{ type: "thread", id: THR }]]);
  const may = [{ name: "gate.allow.set", effects: "write" }, { name: "threads.erase", effects: "write" }, { name: "tasks.list", effects: "read" }].map(mayNameNothing);
  assert.deepEqual(may, [false, true, true]);
});

test("an id in a shape that many actions share is found, and a shape that is missing is an error", async () => {
  const shared = { type: "object", properties: { where: { $ref: "#/$defs/s_1" } } } as never;
  const defs = { s_1: { type: "object", properties: { threadId: { type: "string", pattern: "^thr_[a-z0-9]+$" } } } } as never;
  assert.equal((await hideUnseen(shared, { where: { threadId: THR } }, async () => "shut", defs))?.gone[0]?.id, THR);
  await assert.rejects(hideUnseen(shared, { where: { threadId: THR } }, async () => "shut"));
});

test("an id is found in a list, in one branch of a choice, beside its type, and in a field named after a run", async () => {
  const pair: JsonSchema = { type: "object", properties: { type: { type: "string" }, id: { type: "string" } } };
  const schema: JsonSchema = {
    type: "object",
    properties: {
      threadIds: { type: "array", items: { type: "string", pattern: "^thr_[a-z0-9]+$" } },
      on: { anyOf: [{ type: "object", properties: { event: { type: "string" } } }, { type: "object", properties: { run: { type: "string", pattern: "^run_[a-z0-9]+$" } } }] },
      subject: pair,
      other: pair,
      nodeId: { type: "string" },
      who: { type: "string", pattern: "^(usr|agt|act|svc)_[a-z0-9]+$" },
      teammates: { type: "array", items: { type: "string" } },
      agent: { type: "string" },
      note: { type: "string" },
    },
  };
  const input = { threadIds: [THR], on: { run: RUN }, subject: { type: "run", id: RUN }, other: { type: "goal", id: THR }, nodeId: RUN, who: AGT, teammates: [AGT], agent: AGT, note: AGT };
  const got = (await hideUnseen(schema, input, async () => "shut"))!.input as typeof input;
  for (const v of [got.threadIds[0], got.on.run, got.subject.id, got.other.id, got.nodeId, got.who, got.teammates[0], got.agent]) assert.ok(v !== THR && v !== RUN && v !== AGT, String(v));
  assert.equal(got.note, AGT, "what a person writes stays as it was written");
});

test("a project, a follower, somebody who gets a task: an agent is found in every field that takes a person or an agent, and a task in every field that takes a task", () => {
  const takes: [string, Record<string, unknown>][] = [
    ["projects.members.set", { principal: AGT }],
    ["projects.members.remove", { principal: AGT }],
    ["projects.create", { lead: AGT }],
    ["projects.create", { members: [{ principal: AGT, role: "member" }] }],
    ["projects.plan", { assigned: AGT }],
    ["tasks.followers.add", { follower: AGT }],
    ["automations.followers.add", { follower: AGT }],
    ["automations.promote", { ownerId: AGT }],
    ["chat.make_task", { assigneeId: AGT }],
    ["telephony.number.assign", { assigneeId: AGT }],
    ["huddles.bring", { member: AGT }],
    ["access.exceptions.explain", { principal: AGT }],
    ["tasks.get", { taskId: TSK }],
    ["tasks.create", { parentTaskId: TSK }],
    ["tasks.still_answer", { taskIds: [TSK] }],
    ["threads.start", { pieceId: TSK }],
    ["projects.link_tasks", { fromTaskId: TSK }],
    ["runs.node.start", { dependsOn: [TSK] }],
  ];
  const missed = takes.filter(([name, input]) => {
    const c = registry.capabilities.find((x) => x.name === name);
    assert.ok(c, `${name} is an action`);
    let found = false;
    mapIds(c.input, input, (n) => ((found = true), n.id), registry.$defs);
    return !found;
  });
  assert.deepEqual(missed.map(([name, input]) => `${name} ${JSON.stringify(input)}`), []);
});

test("a closed channel and a closed automation are found in every field that takes one, and named, so a change to them is refused", async () => {
  const CHN = `chn_${"a".repeat(32)}`;
  const AUT = `aut_${"a".repeat(32)}`;
  for (const [name, input, id] of [
    ["channels.join", { channelId: CHN }, CHN],
    ["scheduler.schedule", { roomId: CHN }, CHN],
    ["access.reach", { items: [{ type: "channel", id: CHN }] }, CHN],
    ["access.propose_change", { resource: { type: "channel", id: CHN } }, CHN],
    ["automations.run", { automationId: AUT }, AUT],
    ["access.shares_of", { resource: { type: "automation", id: AUT } }, AUT],
  ] as const) {
    const c = registry.capabilities.find((x) => x.name === name);
    assert.ok(c, `${name} is an action`);
    const got = await hideUnseen(c.input, input, async () => "shut", registry.$defs);
    assert.deepEqual(got?.gone.map((n) => n.id), [id], name);
    assert.ok(!JSON.stringify(got?.input).includes(id), name);
  }
});

test("a closed reply or message goes on under another id and is not named, so the action says what it says of one nobody has", async () => {
  const schema: JsonSchema = { type: "object", properties: { turnId: { type: "string", pattern: "^trn_[a-z0-9]+$" }, messageId: { type: "string" } } };
  const input = { turnId: "trn_aaaaaaaaaaaaaa", messageId: "msg_aaaaaaaaaaaaaa" };
  const got = (await hideUnseen(schema, input, async () => "shut"))!;
  const now = got.input as typeof input;
  assert.match(now.turnId, /^trn_[a-z0-9]{32}$/);
  assert.match(now.messageId, /^msg_[a-z0-9]{32}$/);
  assert.deepEqual(got.gone, []);
  assert.deepEqual(got.back(now), input);
  assert.equal(await hideUnseen(schema, input, async () => "gone"), null);
});
