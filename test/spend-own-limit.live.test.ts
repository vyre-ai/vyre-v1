// Two limits on one agent: the one its owner put on it, and the one the Space's owner set. Pressing "Raise once" lifts only the limit the question was about, only for whoever may still decide it, and only in the period it was asked for.
import test from "node:test";
import assert from "node:assert/strict";
import { modelled, ok } from "./support/model-space.ts";
import { DOLLAR, person, agentOf, spent, ask, questions, raises, press, REFUSED } from "./support/limit-people.ts";

test("raising the limit on your own agent never lifts the one the Space's owner set on it", { timeout: 300_000 }, async () =>
  modelled(async (d, owner) => {
    const mia = await person(d, owner, "Member", "mia", "Mia");
    const agentId = await agentOf(d, mia, [owner]);
    await ok(d, owner.token, "engine.spend.caps.set", { scope: "agent", scopeId: agentId, caps: { dayMicros: 5 * DOLLAR } });
    await ok(d, mia.token, "agents.update", { agentId, patch: { limits: { dayCostMicros: 4 * DOLLAR } } });
    spent(d, agentId, mia, 4.2);
    assert.match(await ask(d, mia, agentId), /Raise it in Needs you/);
    const [own] = await questions(d, mia);
    assert.ok(own, "their own limit is their own question");
    assert.deepEqual(await questions(d, owner), [], "the owner is not asked about it");
    await press(d, mia, own.id);
    assert.equal(raises(d), 1);
    assert.match(await ask(d, mia, agentId), /^completed/, "between the two limits it goes on");
    spent(d, agentId, mia, 1);
    const second = await ask(d, mia, agentId);
    assert.match(second, REFUSED, "the owner's $5 still holds");
    assert.match(second, /Someone who can raise it was asked/);
    assert.deepEqual(await questions(d, mia), [], "it is not theirs to raise");
    const [theirs] = await questions(d, owner);
    assert.ok(theirs, "now the owner is asked");
    assert.match(String(theirs.why), /of \$5\.00/);
    await press(d, owner, theirs.id);
    assert.match(await ask(d, mia, agentId), /^completed/, "the owner raised it");
    spent(d, agentId, mia, 3);
    assert.match(await ask(d, mia, agentId), /Raise it in Needs you/, "$8 is their own limit with its raise: the owner's raise did not lift that one");
  }),
);

test("yesterday's question raises nothing today", { timeout: 300_000 }, async () =>
  modelled(async (d, owner, lead) => {
    await ok(d, owner.token, "engine.spend.caps.set", { scope: "person", scopeId: owner.id, caps: { turnsPerDay: 1 } });
    assert.match(await ask(d, owner, lead), /^completed/);
    assert.match(await ask(d, owner, lead), REFUSED);
    const [old] = await questions(d, owner);
    assert.ok(old);
    const real = Date.now;
    Date.now = () => real() + 86_400_000;
    try {
      await press(d, owner, old.id);
      assert.equal(raises(d), 0);
      assert.match(await ask(d, owner, lead), /^completed/, "the new day has its own answer");
      assert.match(await ask(d, owner, lead), REFUSED, "and only that one");
      const [fresh] = await questions(d, owner);
      assert.ok(fresh, "today has its own question");
      await press(d, owner, fresh.id);
      assert.equal(raises(d), 1, "which still works");
    } finally {
      Date.now = real;
    }
  }),
);

test("Raise once on a limit of zero lets one answer through, and then asks again", { timeout: 300_000 }, async () =>
  modelled(async (d, owner, lead) => {
    await ok(d, owner.token, "engine.spend.caps.set", { scope: "person", scopeId: owner.id, caps: { turnsPerDay: 0 } });
    assert.match(await ask(d, owner, lead), REFUSED);
    const [first] = await questions(d, owner);
    assert.ok(first);
    await press(d, owner, first.id);
    assert.match(await ask(d, owner, lead), /^completed/);
    assert.match(await ask(d, owner, lead), REFUSED);
    assert.equal((await questions(d, owner)).length, 1, "asked again");
  }),
);
