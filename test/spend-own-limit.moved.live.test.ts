// An agent changes hands while its limit is used up: the question follows the agent, and only whoever has it now can raise the limit.
import test from "node:test";
import assert from "node:assert/strict";
import { modelled, ok } from "./support/model-space.ts";
import { DOLLAR, person, agentOf, spent, ask, questions, raises, press, REFUSED } from "./support/limit-people.ts";

test("whoever gave the agent away can not raise its limit any more, and the new owner is asked", { timeout: 300_000 }, async () =>
  modelled(async (d, owner) => {
    const mia = await person(d, owner, "Member", "mia", "Mia");
    const ben = await person(d, owner, "Member", "ben", "Ben");
    const agentId = await agentOf(d, mia, []);
    await ok(d, mia.token, "agents.update", { agentId, patch: { limits: { dayCostMicros: DOLLAR } } });
    spent(d, agentId, mia, 1.5);
    assert.match(await ask(d, mia, agentId), REFUSED);
    const [old] = await questions(d, mia);
    assert.ok(old);
    await ok(d, mia.token, "agents.set_owner", { agentId, ownerId: ben.id });
    await press(d, mia, old.id);
    assert.equal(raises(d), 0, "a press by the old owner raises nothing");
    assert.match(await ask(d, ben, agentId), /Raise it in Needs you/);
    const [now] = await questions(d, ben);
    assert.ok(now, "the new owner is asked");
    await press(d, ben, now.id);
    assert.equal(raises(d), 1);
    assert.match(await ask(d, ben, agentId), /^completed/);
  }),
);

test("a question that was never answered moves to the new owner of the agent", { timeout: 300_000 }, async () =>
  modelled(async (d, owner) => {
    const mia = await person(d, owner, "Member", "mia", "Mia");
    const ben = await person(d, owner, "Member", "ben", "Ben");
    const agentId = await agentOf(d, mia, []);
    await ok(d, mia.token, "agents.update", { agentId, patch: { limits: { dayCostMicros: DOLLAR } } });
    spent(d, agentId, mia, 1.5);
    await ask(d, mia, agentId);
    assert.equal((await questions(d, mia)).length, 1);
    await ok(d, mia.token, "agents.set_owner", { agentId, ownerId: ben.id });
    await ask(d, ben, agentId);
    assert.equal((await questions(d, ben)).length, 1, "the new owner is asked");
    assert.deepEqual(await questions(d, mia), [], "the old owner is not asked any more");
    await ok(d, ben.token, "agents.set_owner", { agentId, ownerId: mia.id });
    assert.match(await ask(d, mia, agentId), /Raise it in Needs you/);
    const [back] = await questions(d, mia);
    assert.ok(back, "the agent came back, and so does the question");
    assert.deepEqual(await questions(d, ben), []);
    await press(d, mia, back.id);
    assert.equal(raises(d), 1);
    assert.match(await ask(d, mia, agentId), /^completed/);
  }),
);

test("a press that came while the agent was somebody else's does not use up the question for good", { timeout: 300_000 }, async () =>
  modelled(async (d, owner) => {
    const mia = await person(d, owner, "Member", "mia", "Mia");
    const ben = await person(d, owner, "Member", "ben", "Ben");
    const agentId = await agentOf(d, mia, []);
    await ok(d, mia.token, "agents.update", { agentId, patch: { limits: { dayCostMicros: DOLLAR } } });
    spent(d, agentId, mia, 1.5);
    await ask(d, mia, agentId);
    const [old] = await questions(d, mia);
    assert.ok(old);
    await ok(d, mia.token, "agents.set_owner", { agentId, ownerId: ben.id });
    await press(d, mia, old.id);
    await ok(d, ben.token, "agents.set_owner", { agentId, ownerId: mia.id });
    await ask(d, mia, agentId);
    const [again] = await questions(d, mia);
    assert.ok(again, "asked again");
    await press(d, mia, again.id);
    assert.match(await ask(d, mia, agentId), /^completed/);
  }),
);
