// An agent puts a private task into a project when its person named that project in the chat, or when a person says yes to it (lead, 22 Dec 2026). Every way that opens one is asked the same, and work that opens nothing is not asked.
import test from "node:test";
import assert from "node:assert/strict";
import { okAs } from "./vault-turn-asker-kit.ts";
import { type J, key, noah, owner, raw, settle, space, waits, wasHeld, wentThrough } from "./support/private-task-kit.ts";
import { privateFiling } from "../host/src/seams/private-filing.ts";

test("a private agent's task: an agent's call waits for a person, a person's own does not", { timeout: 300_000 }, async () => {
  const s = await space();
  const { d, diary, team, garden } = s;
  try {
    const mine = { kind: "agent", id: diary };
    const t = await s.make("Possum fence", mine);
    assert.equal(await s.opens(t), false);
    for (const [cap, input] of [
      ["tasks.links.add", { taskId: t, recordId: garden }],
      ["tasks.update", { taskId: t, fields: { project: garden } }],
    ] as const) {
      const r = await raw(d, `${diary}+${owner}`, cap, { ...input, idempotencyKey: key() });
      waits(r, cap);
      assert.equal(s.filed(t), null, `${cap} changed nothing`);
    }
    // whoever may not see the task learns nothing: the answer is that of a task that is not there
    const told = await raw(d, `${team}+${noah}`, "tasks.links.add", { taskId: t, recordId: garden, idempotencyKey: key() });
    const gone = await raw(d, `${team}+${noah}`, "tasks.links.add", { taskId: "tsk_nosuchtask0000000000", recordId: garden, idempotencyKey: key() });
    assert.equal(told.status, gone.status, told.text);
    assert.doesNotMatch(told.text, /private|needs_approval|held/);

    // everything else goes on
    await okAs(d, `${diary}+${owner}`, "tasks.update", { taskId: t, summary: "Two posts left", idempotencyKey: key() });
    const open = await s.make("Team hedge", { kind: "agent", id: team });
    await okAs(d, `${team}+${owner}`, "tasks.links.add", { taskId: open, recordId: garden, idempotencyKey: key() });
    assert.equal(s.filed(open), garden, "a team agent files its own task");

    // under a task that is in the project, or that goes there later, it stays closed, so nobody is asked
    await okAs(d, `${diary}+${owner}`, "tasks.update", { taskId: t, parentTaskId: open, idempotencyKey: key() });
    await settle(d);
    assert.equal(await s.opens(t), false, "put under a task of the project");
    const above = await s.make("Big plan", { kind: "person", id: owner });
    const below = await s.make("Bilby note", mine, { parentTaskId: above });
    const plain = await s.make("Plain part", { kind: "person", id: owner }, { parentTaskId: above });
    await okAs(d, owner, "tasks.links.add", { taskId: above, recordId: garden, idempotencyKey: key() });
    await settle(d);
    assert.equal(await s.opens(plain), true, "an ordinary task goes along with the one above it");
    assert.equal(await s.opens(below), false, "a private one does not");

    await okAs(d, owner, "tasks.links.add", { taskId: t, recordId: garden, idempotencyKey: key() });
    await settle(d);
    assert.equal(await s.opens(t), true, "its person put it there");
  } finally {
    await d.stop();
  }
});

test("a yes for one task does not open the private task under it, and it means the task whose chat this is", { timeout: 300_000 }, async () => {
  const s = await space();
  const { d, team, garden } = s;
  try {
    const me = { kind: "person", id: owner };
    const chat = await s.chat(team);
    const above = await s.make("Plan", me, { source: { kind: "chat", id: chat } });
    const below = await s.make("Salary note", me, { parentTaskId: above, source: { kind: "chat", id: chat } });
    await settle(d);
    for (const id of [above, below]) assert.equal(await s.opens(id), false, "closed with its chat");
    wasHeld(await s.turn(await s.chat(team), team, "Put the plan task in Garden", "tasks_links_add", { taskId: above, recordId: garden }), "a second task would open");
    assert.equal(await s.opens(below), false);

    const own = await s.make("Pond", me, { source: { kind: "chat", id: chat } });
    await settle(d);
    assert.equal(await s.opens(own), false);
    const threadId = (await okAs(d, owner, "tasks.get", { taskId: own })).task.threadId as string;
    await okAs(d, owner, "threads.add_agent", { threadId, agentId: team, mode: "lead", idempotencyKey: key() });
    await okAs(d, owner, "threads.set_mode", { threadId, mode: "auto", idempotencyKey: key() });
    wentThrough(await s.turn(threadId, team, "Put it in Garden", "tasks_links_add", { taskId: own, recordId: garden }), "it, in the task's own chat");
    await settle(d);
    assert.equal(await s.opens(own), true);
  } finally {
    await d.stop();
  }
});

test("a task made in a private chat asks when it would open to somebody, also under another task", { timeout: 300_000 }, async () => {
  const s = await space();
  const { d, team, garden } = s;
  try {
    const chat = await s.chat(team);
    const me = { kind: "person", id: owner };
    const born = async (title: string, more: J = {}): Promise<string> => {
      const id = await s.make(title, me, { source: { kind: "chat", id: chat }, ...more });
      await settle(d);
      return id;
    };
    const [a, b] = [await born("Hedge talk"), await born("Pond talk")];
    assert.equal(await s.opens(a), false, "closed with its chat");
    const filed = await s.make("In the garden", me);
    await okAs(d, owner, "tasks.links.add", { taskId: filed, recordId: garden, idempotencyKey: key() });
    const above = await s.make("Big plan", me);
    const below = await born("Small talk", { parentTaskId: above });
    await settle(d);
    const as = `${team}+${owner}`;
    for (const [why, cap, input] of [
      ["into the project", "tasks.links.add", { taskId: a, recordId: garden }],
      ["under a task of the project", "tasks.update", { taskId: b, parentTaskId: filed }],
      ["with the task above it", "tasks.links.add", { taskId: above, recordId: garden }],
    ] as const) {
      const r = await raw(d, as, cap, { ...input, idempotencyKey: key() });
      waits(r, why);
    }
    await settle(d);
    for (const id of [a, b, below]) assert.equal(await s.opens(id), false);
    // a person does it at once
    await okAs(d, owner, "tasks.update", { taskId: b, parentTaskId: filed, idempotencyKey: key() });
    await settle(d);
    assert.equal(await s.opens(b), true);
  } finally {
    await d.stop();
  }
});

test("a call in a person's name with an agent behind it is refused, their own press is not", () => {
  const person = { kind: "person", id: owner } as const;
  const no = privateFiling(() => true);
  const input = { taskId: "tsk_a", recordId: "rec_a" };
  assert.equal(no("tasks.links.add", input, { principal: person, forAgent: "agt_a" } as never)?.code, "permission.no_grant");
  assert.equal(no("tasks.links.add", input, { principal: person } as never), null);
  assert.equal(no("tasks.links.add", input, { principal: { kind: "agent", id: "agt_a" } } as never), null, "the Gate asks for an agent");
  assert.equal(no("tasks.get", input, { principal: person, forAgent: "agt_a" } as never), null);
  assert.equal(privateFiling(() => false)("tasks.links.add", input, { principal: person, forAgent: "agt_a" } as never), null);
  for (const cap of ["tasks.assign", "tasks.delegate"]) {
    assert.equal(no(cap, input, { principal: person, forAgent: "agt_a" } as never)?.code, "permission.no_grant", cap);
    assert.equal(no(cap, input, { principal: person } as never), null, cap);
  }
});
