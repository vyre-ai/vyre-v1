// A person's agent may read that person's private task (ticket 765). Two ways it could pass it on too far: its answer in a chat that others read, and the cards that ask that person for something.
import test from "node:test";
import assert from "node:assert/strict";
import { okAs } from "./vault-turn-asker-kit.ts";
import { waitFor } from "./memory-live-kit.ts";
import { key, noah, owner, raw, settle, space, waits, wasHeld, wentThrough } from "./support/private-task-kit.ts";

const WORD = "Zebrafinch";

test("what an agent read in a private task is not said to somebody in the chat who may not open it", { timeout: 300_000 }, async () => {
  const s = await space();
  const { d, team } = s;
  try {
    const task = await s.make(`${WORD} letter`, { kind: "person", id: owner });
    await settle(d);
    const said = async (threadId: string, who: string): Promise<string> => JSON.stringify(await okAs(d, who, "chat.messages.list", { threadId }));
    const ask = async (threadId: string, body: string): Promise<void> => {
      await s.turn(threadId, team, body, "tasks_get", { taskId: task });
      await settle(d);
    };

    // alone with the agent, the person is told: the agent does read it
    const mine = await s.chat(team);
    await ask(mine, "Read the letter task and tell us");
    await waitFor(async () => ((await said(mine, owner)).includes("taskId") || (await said(mine, owner)).split(WORD).length > 1 ? true : null));
    assert.ok((await said(mine, owner)).includes(WORD), "its own person is told");

    const both = await s.chat(team);
    await okAs(d, owner, "threads.members.add", { threadId: both, personId: noah });
    await ask(both, "Read the letter task and tell us, please");
    assert.notEqual((await raw(d, noah, "tasks.get", { taskId: task })).status, 200, "the other one may not open it");
    assert.ok(!(await said(both, noah)).includes(WORD), "and is not told in the chat");
  } finally {
    await d.stop();
  }
});

test("a person's agent can not open a request for access or a request for a yes made to that person", { timeout: 300_000 }, async () => {
  const s = await space();
  const { d, team, diary, garden } = s;
  try {
    const mine = `${team}+${owner}`;
    const task = await s.make(`${WORD} letter`, { kind: "person", id: owner });
    await settle(d);
    assert.equal((await raw(d, mine, "tasks.get", { taskId: task })).status, 200, "the agent reads the person's own task");

    await okAs(d, noah, "access.request", { resource: { type: "task", id: task }, level: "view", idempotencyKey: key() });
    const card = await waitFor(async () => {
      await d.hooks?.pump?.();
      const rows = (await okAs(d, owner, "tasks.list", { scope: "all", limit: 500 })).tasks as { id: string; title: string }[];
      return rows.find((t) => t.title.includes("asks for"))?.id ?? null;
    });
    const move = await s.make("Fence", { kind: "agent", id: diary });
    const held = wasHeld(await s.turn(await s.chat(diary), diary, "Go on", "tasks_links_add", { taskId: move, recordId: garden }), "a move nobody asked for");
    await settle(d);
    for (const [what, id] of [["the access request", card], ["the request for a yes", held["taskId"] as string]] as const) {
      assert.equal((await raw(d, owner, "tasks.get", { taskId: id })).status, 200, `${what}: the person opens it`);
      assert.notEqual((await raw(d, mine, "tasks.get", { taskId: id })).status, 200, `${what}: their agent does not`);
    }
  } finally {
    await d.stop();
  }
});

test("an agent asks before it hands a private task to somebody who can not read it now", { timeout: 300_000 }, async () => {
  const s = await space();
  const { d, team, diary } = s;
  try {
    const mine = `${team}+${owner}`;
    const task = await s.make(`${WORD} letter`, { kind: "person", id: owner });
    await settle(d);
    for (const to of [{ kind: "person", id: noah }, { kind: "agent", id: team }]) {
      waits(await raw(d, mine, "tasks.assign", { taskId: task, slot: "assigned", to, idempotencyKey: key() }), `to ${to.id}`);
      await settle(d);
      assert.equal(await s.opens(task), false, `${to.id}: nothing opened yet`);
    }
    wasHeld(await s.turn(await s.chat(team), team, "Give the letter to Noah", "tasks_assign", { taskId: task, slot: "assigned", to: { kind: "person", id: noah } }), "in a turn");
    // to the owner's own private agent nobody new can read it, so it goes through
    wentThrough(await s.turn(await s.chat(diary), diary, "Take the letter", "tasks_assign", { taskId: task, slot: "assigned", to: { kind: "agent", id: diary } }), "to a private agent");
    assert.equal(await s.opens(task), false);
  } finally {
    await d.stop();
  }
});

test("a private task taken back from a shared agent is private again", { timeout: 300_000 }, async () => {
  const s = await space();
  const { d, team } = s;
  try {
    const task = await s.make(`${WORD} letter`, { kind: "person", id: owner });
    const under = await s.make("Stamps", { kind: "person", id: owner }, { parentTaskId: task });
    await settle(d);
    const give = async (to: object): Promise<void> => {
      await okAs(d, owner, "tasks.assign", { taskId: task, slot: "assigned", to, idempotencyKey: key() });
      await settle(d);
    };
    await give({ kind: "agent", id: team });
    assert.equal(await s.opens(task), true, "with the shared agent everybody reads it");
    await give({ kind: "person", id: owner });
    assert.equal(await s.opens(task), false, "taken back");
    assert.equal(await s.opens(under), false, "and what is under it");
    assert.equal((await raw(d, owner, "tasks.get", { taskId: task })).status, 200, "its maker keeps it");
  } finally {
    await d.stop();
  }
});
