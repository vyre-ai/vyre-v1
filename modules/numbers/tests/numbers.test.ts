import { madeAt } from "../../../lib/text-from.ts";
// The rules that do not need a booted daemon: who may change a meaning, personal meanings, typed numbers, and totals that cannot be given in full.
import test from "node:test";
import assert from "node:assert/strict";
import { harness, ADMIN, BO, GUEST, TV } from "../fixtures/harness.ts";

const typed = { kind: "typed" };
async function approved(h: ReturnType<typeof harness>, name: string, rule: unknown) {
  const { suggestionId } = await h.call("numbers.suggest", { name, sentence: `${name}, as agreed`, rule }, ADMIN);
  await h.call("numbers.approve", { name, suggestionId }, ADMIN);
}

test("an agent can suggest but not approve, even acting for an admin", async () => {
  const h = harness();
  const agent = { id: "agt_one", kind: "agent" as const, actingFor: ADMIN.id };
  const { suggestionId } = await h.call("numbers.suggest", { name: "Mood", sentence: "Team mood", rule: typed }, agent);
  await assert.rejects(h.call("numbers.approve", { name: "Mood", suggestionId }, agent), /Only a person/);
  await assert.rejects(h.call("numbers.approve", { name: "Mood", suggestionId }, { ...ADMIN, origin: "mcp" }), /Only a person/);
  await assert.rejects(h.call("numbers.approve", { name: "Mood", suggestionId }, BO), /Only an admin/);
});

test("your own newer suggestion takes the place of your older one, and another person's waits beside it", async () => {
  const h = harness();
  const first = await h.call("numbers.suggest", { name: "Mood", sentence: "one", rule: typed }, BO);
  const theirs = await h.call("numbers.suggest", { name: "mood", sentence: "admin's", rule: typed }, ADMIN);
  await h.call("numbers.suggest", { name: "mood", sentence: "two", rule: typed }, BO);
  await assert.rejects(h.call("numbers.approve", { name: "Mood", suggestionId: first.suggestionId }, ADMIN), /no longer waiting/);
  await h.call("numbers.approve", { name: "Mood", suggestionId: theirs.suggestionId }, ADMIN);
});

test("only an admin or the one who suggested it can turn a suggestion down", async () => {
  const h = harness();
  const { suggestionId } = await h.call("numbers.suggest", { name: "Mood", sentence: "one", rule: typed }, ADMIN);
  await assert.rejects(h.call("numbers.dismiss", { name: "Mood", suggestionId }, BO), /Only an admin/);
  const agent = { id: "agt_one", kind: "agent" as const, actingFor: ADMIN.id };
  await assert.rejects(h.call("numbers.dismiss", { name: "Mood", suggestionId }, agent), /Only a person/);
  await assert.rejects(h.call("numbers.mine", { name: "Mood", sentence: "mine", rule: typed }, agent), /Only you/);
  await h.call("numbers.dismiss", { name: "Mood", suggestionId }, ADMIN);
  assert.deepEqual(await h.call("numbers.get", { name: "Mood" }, ADMIN), {});
});

test("an agent that works for two people can not turn down for one what it suggested for the other", async () => {
  const h = harness();
  const agent = { id: "agt_one", kind: "agent" as const };
  const { suggestionId } = await h.call("numbers.suggest", { name: "Mood", sentence: "for the admin", rule: typed }, { ...agent, actingFor: ADMIN.id });
  await assert.rejects(h.call("numbers.dismiss", { name: "Mood", suggestionId }, { ...agent, actingFor: BO.id }), /Only a person/);
  await h.call("numbers.dismiss", { name: "Mood", suggestionId }, { ...agent, actingFor: ADMIN.id });
});

test("your own meaning answers only you, only when asked for yourself, and says so", async () => {
  const h = harness({ counts: (f) => (f === undefined ? 10 : 4) });
  await approved(h, "Lead", { kind: "records", type: "lead" });
  await h.call("numbers.mine", { name: "Lead", sentence: "Only warm ones", rule: { kind: "records", type: "lead", filter: { field: "warm", op: "eq", value: true } } }, BO);
  const mine = await h.call("numbers.value", { name: "Lead", mine: true }, BO);
  assert.deepEqual([mine.value, mine.meaning], [4, "yours"]);
  assert.equal((await h.call("numbers.value", { name: "Lead" }, BO)).value, 10, "shared numbers use the company's");
  assert.equal((await h.call("numbers.value", { name: "Lead", mine: true }, ADMIN)).value, 10);
});

test("a typed number comes from a person, for a day that has happened", async () => {
  const h = harness();
  await approved(h, "Mood", typed);
  assert.match((await h.call("numbers.value", { name: "Mood" }, BO)).ask, /What was it/);
  await assert.rejects(h.call("numbers.type", { name: "Mood", value: 9 }, { id: "agt_one", kind: "agent" }), /Only a person/);
  await assert.rejects(h.call("numbers.type", { name: "Mood", value: 9, on: "2099-01-01" }, ADMIN), /not happened/);
  await assert.rejects(h.call("numbers.type", { name: "Mood", value: 1 }, BO), /Only who keeps/);
  await h.call("numbers.type", { name: "Mood", value: 7, on: "2025-11-01" }, ADMIN);
  const r = await h.call("numbers.value", { name: "Mood" }, BO);
  assert.deepEqual([r.value, r.asOf], [7, "2025-11-01"]);
  assert.equal((await h.call("numbers.value", { name: "Mood", from: "2025-11-02" }, BO)).known, false);
});

test("how many there are cannot be said for an earlier day", async () => {
  const h = harness({ counts: () => 5 });
  await approved(h, "Customers", { kind: "records", type: "lead" });
  const r = await h.call("numbers.value", { name: "Customers", to: "2025-01-01" }, BO);
  assert.equal(r.known, false);
  assert.equal(r.value, undefined);
});

test("no total when a row or an amount is missing, or the currencies differ", async () => {
  for (const [rows, why] of [
    [[{ fields: { fee: 1 } }], /rows are hidden/],
    [[{ fields: { fee: 1 } }, { fields: {} }], /amounts are hidden/],
    [[{ fields: { fee: { amount: 1, currency: "USD" } } }, { fields: { fee: { amount: 1, currency: "THB" } } }], /more than one currency/],
  ] as const) {
    const h = harness({ counts: () => 2, rows: [...rows] });
    await approved(h, "Fees", { kind: "records", type: "lead", sum: "fee" });
    const r = await h.call("numbers.value", { name: "Fees" }, BO);
    assert.equal(r.known, false);
    assert.equal(r.value, undefined);
    assert.match(r.why, why);
  }
});

test("a suggestion has an id that carries its time, so one written after outside words is known when it is read", async () => {
  const h = harness();
  const { suggestionId } = await h.call("numbers.suggest", { name: "Mood", sentence: "one", rule: typed }, ADMIN);
  assert.notEqual(madeAt(suggestionId), null);
});

const agentOf = (person: string) => ({ id: "agt_one", kind: "agent" as const, actingFor: person });
const askedBy = (person: string) => ({ ...agentOf(person), asked: person });

test("an agent approves, types and turns down when the person it works for asked it to", async () => {
  const h = harness();
  const { suggestionId } = await h.call("numbers.suggest", { name: "Mood", sentence: "Team mood", rule: typed }, BO);
  await h.call("numbers.approve", { name: "Mood", suggestionId }, askedBy(ADMIN.id));
  await h.call("numbers.type", { name: "Mood", value: 8 }, askedBy(ADMIN.id));
  assert.equal((await h.call("numbers.value", { name: "Mood" }, BO)).value, 8);
  const next = await h.call("numbers.suggest", { name: "Mood", sentence: "Another", rule: typed }, BO);
  await h.call("numbers.dismiss", { name: "Mood", suggestionId: next.suggestionId }, askedBy(ADMIN.id));
});

test("an agent gets no more than the person who asked: a member's agent approves and types nothing for the company", async () => {
  const h = harness();
  await approved(h, "Mood", typed);
  const { suggestionId } = await h.call("numbers.suggest", { name: "Mood", sentence: "Another", rule: typed }, ADMIN);
  await assert.rejects(h.call("numbers.approve", { name: "Mood", suggestionId }, askedBy(BO.id)), /Only an admin/);
  await assert.rejects(h.call("numbers.type", { name: "Mood", value: 8 }, askedBy(BO.id)), /Only who keeps/);
});

test("an agent whose turn the person did not start, and an agent asked by somebody else, decide nothing", async () => {
  const h = harness();
  const { suggestionId } = await h.call("numbers.suggest", { name: "Mood", sentence: "Team mood", rule: typed }, BO);
  const { actingFor: _nobody, ...forNobody } = askedBy(ADMIN.id);
  for (const who of [agentOf(ADMIN.id), { ...agentOf(ADMIN.id), asked: BO.id }, forNobody]) {
    await assert.rejects(h.call("numbers.approve", { name: "Mood", suggestionId }, who), /Only a person/);
    await assert.rejects(h.call("numbers.type", { name: "Mood", value: 1 }, who), /Only a person/);
  }
});

test("an agent can not put its own suggestion in force, even when asked", async () => {
  const h = harness();
  const { suggestionId } = await h.call("numbers.suggest", { name: "Mood", sentence: "Mine", rule: typed }, agentOf(ADMIN.id));
  await assert.rejects(h.call("numbers.approve", { name: "Mood", suggestionId }, askedBy(ADMIN.id)), /person/i);
});

test("a guest is told no company number or what it means, and a TV still reads it", async () => {
  const h = harness({ counts: () => 3 });
  await approved(h, "Customers", { kind: "records", type: "lead" });
  assert.deepEqual(await h.call("numbers.list", {}, GUEST), { numbers: [] });
  assert.deepEqual(await h.call("numbers.get", { name: "Customers" }, GUEST), {});
  const said = await h.call("numbers.value", { name: "Customers" }, GUEST);
  assert.deepEqual([said.known, said.value], [false, undefined]);
  assert.doesNotMatch(JSON.stringify(said), /as agreed/);
  assert.equal((await h.call("numbers.value", { name: "Customers" }, TV)).value, 3);
  assert.match(JSON.stringify(await h.call("numbers.get", { name: "Customers" }, TV)), /as agreed/);
});
