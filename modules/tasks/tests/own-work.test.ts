// Nobody approves their own work, also not through a second agent. A person may, and may say yes when an agent asks.
import test from "node:test";
import assert from "node:assert/strict";
import { harness, reasonOf } from "../fixtures/db.ts";
import type { Harness } from "../fixtures/db.ts";
import { alice, as, bob, bot, bot2, newTask, cara, owner, support } from "../fixtures/seed.ts";

type Who = Parameters<Harness["call"]>[2];
const maker = as(bot, { actingFor: alice.id });
const helper = as(bot2, { actingFor: alice.id });
const made = async (h: Harness, over: Record<string, unknown>, who: Who): Promise<string> =>
  (await h.call("tasks.create", newTask(over), who)).task.id as string;
const why = (p: Promise<unknown>): Promise<unknown> => p.then(() => "went through", reasonOf);
const approve = (h: Harness, taskId: string, who: Who): Promise<unknown> =>
  why(h.call("tasks.act", { taskId, action: "approve" }, who));
const review = (h: Harness, taskId: string, verdict: string, who: Who): Promise<unknown> =>
  why(h.call("tasks.review", { taskId, verdict, ...(verdict === "approve" ? {} : { fixes: ["Add the date"] }) }, who));

test("a review an agent asked for is approved by no agent, whoever it was given to", async () => {
  const h = harness();
  for (const assigned of [bot, bot2, alice])
    for (const who of [maker, helper]) {
      const id = await made(h, { kind: "review", assigned }, maker);
      assert.notEqual(await approve(h, id, who), "went through", `${assigned.id} by ${who.id}`);
      assert.equal((await h.call("tasks.get", { taskId: id }, maker)).task.state, "in_review");
    }
  const own = await made(h, { kind: "review", assigned: alice }, maker);
  assert.equal(await approve(h, own, maker), "self_review", "in the person's name");
  const second = await made(h, { kind: "review", assigned: bot2 }, maker);
  assert.equal(await approve(h, second, helper), "self_review", "a second agent");
});

test("the same for a request to approve, by any button", async () => {
  const h = harness();
  const id = await made(h, { kind: "approve", assigned: bot2 }, maker);
  assert.equal(await why(h.call("tasks.act", { taskId: id, action: "approve" }, helper)), "self_review");
  assert.equal(await why(h.call("tasks.transition", { taskId: id, to: "done" }, helper)), "self_review");
});

test("a person approves it, or says yes when the agent asks", async () => {
  const h = harness();
  const mine = await made(h, { kind: "review", assigned: alice }, maker);
  assert.equal(await approve(h, mine, { id: alice.id }), "went through");
  const asked = await made(h, { kind: "review", assigned: bot2 }, maker);
  assert.equal(await approve(h, asked, { ...helper, approvedBy: bot.id } as Who), "self_review", "an agent's yes");
  assert.equal(await approve(h, asked, { ...helper, approvedBy: alice.id } as Who), "went through");
});

test("a worker that made its own task does not get it approved by the agent it chose", async () => {
  const h = harness();
  const id = await made(h, { assigned: bot, reviewer: bot2 }, maker);
  await h.call("tasks.transition", { taskId: id, to: "in_review" }, maker);
  assert.equal(await review(h, id, "approve", helper), "self_review");
  assert.equal(await review(h, id, "send_back", helper), "went through", "sending it back is no approval");
});

test("an agent approves what a person, or the lead of the work, gave it to check", async () => {
  const h = harness();
  const given = await made(h, { kind: "review", assigned: bot2 }, { id: owner.id });
  assert.equal(await approve(h, given, as(bot2, { actingFor: owner.id })), "went through");
  const lead = as({ kind: "agent", id: "agt_lead" }, { actingFor: alice.id });
  const id = await made(h, { assigned: bot, reviewer: bot2 }, lead);
  await h.call("tasks.transition", { taskId: id, to: "in_review" }, maker);
  assert.equal(await review(h, id, "approve", helper), "went through");
});

test("a Space that allows self review keeps its choice", async () => {
  const h = harness();
  h.policy("tasks.allow_self_review", true);
  const id = await made(h, { kind: "review", assigned: bot2 }, maker);
  assert.equal(await approve(h, id, helper), "went through");
});

/** The Space's agents, each with the agent that made it. An agent that is not listed cannot be read. */
const madeBy = (makers: Record<string, string | undefined>): Harness =>
  harness({
    calls: {
      "agents.get": (i) => {
        const { agentId } = i as { agentId: string };
        if (!(agentId in makers)) throw Object.assign(new Error("hidden"), { code: "permission.no_grant" });
        return { agent: { agentId, madeBy: makers[agentId] } };
      },
    },
  });
const agt = (id: string): { kind: "agent"; id: string } => ({ kind: "agent", id });
const low = agt("agt_low");
const lead = agt("agt_lead");
const by = (who: { kind: "agent"; id: string }): Who => as(who, { actingFor: alice.id });
const reviewed = async (h: Harness, over: Record<string, unknown>, creator: Who, worker: Who): Promise<string> => {
  const id = await made(h, over, creator);
  await h.call("tasks.transition", { taskId: id, to: "in_review" }, worker);
  return id;
};
const setDone = (h: Harness, taskId: string, who: Who): Promise<unknown> =>
  why(h.call("tasks.transition", { taskId, to: "done" }, who));

test("a helper does not finish the work of the agent that made it, by any button", async () => {
  const h = madeBy({ [bot.id]: undefined, [bot2.id]: bot.id });
  const id = await reviewed(h, { assigned: bot, reviewer: bot2 }, helper, maker);
  assert.equal(await setDone(h, id, helper), "self_review", "transition");
  assert.equal(await approve(h, id, helper), "self_review", "act");
  assert.equal(await review(h, id, "approve", helper), "self_review", "review");
  assert.equal((await h.call("tasks.get", { taskId: id }, maker)).task.state, "in_review");
  assert.equal(await setDone(h, id, { ...helper, approvedBy: alice.id } as Who), "went through", "a person said yes");
});

test("the last approval is the same", async () => {
  const h = madeBy({ [bot.id]: undefined, [bot2.id]: bot.id });
  const id = await made(h, { assigned: bot, approver: bot2 }, helper);
  await h.call("tasks.transition", { taskId: id, to: "awaiting_approval" }, maker);
  assert.equal(await why(h.call("tasks.decide", { taskId: id, verdict: "approve" }, helper)), "self_review");
  assert.equal(await setDone(h, id, helper), "self_review");
});

test("nor does a helper's helper, whichever of them made the task", async () => {
  const free = agt("agt_free");
  const h = madeBy({ [bot.id]: undefined, [bot2.id]: bot.id, [low.id]: bot2.id, [free.id]: undefined });
  const own = await reviewed(h, { assigned: bot, reviewer: low }, by(low), maker);
  assert.equal(await setDone(h, own, by(low)), "self_review");
  const other = await reviewed(h, { assigned: bot, reviewer: free }, by(low), maker);
  assert.equal(await setDone(h, other, by(free)), "self_review", "the helper chose who checks");
});

test("a helper named as checker by another agent does not approve its maker's work", async () => {
  const h = madeBy({ [lead.id]: undefined, [bot.id]: undefined, [bot2.id]: bot.id });
  const id = await reviewed(h, { assigned: bot, reviewer: bot2 }, by(lead), maker);
  assert.equal(await setDone(h, id, helper), "self_review");
  assert.equal(await review(h, id, "send_back", helper), "went through", "sending it back is no approval");
});

test("when it cannot be read where an agent comes from, a person decides", async () => {
  const h = madeBy({ [bot.id]: undefined });
  const id = await reviewed(h, { assigned: bot, reviewer: lead }, by(lead), maker);
  assert.equal(await setDone(h, id, by(lead)), "self_review");
});

test("an agent checks the work it gave to its own helper, also when it is a helper itself", async () => {
  const h = madeBy({ [bot.id]: undefined, [bot2.id]: bot.id, [low.id]: bot2.id });
  const id = await reviewed(h, { assigned: low, reviewer: bot2 }, helper, by(low));
  assert.equal(await setDone(h, id, helper), "use_act", "not by moving it");
  assert.equal(await review(h, id, "approve", helper), "went through");
});

test("work handed to somebody else stays the work of every agent that had it", async () => {
  const h = madeBy({ [bot.id]: undefined, [bot2.id]: undefined, [low.id]: bot.id });
  // also when it did not say that it started: its files and its answers may be in the work
  for (const [boss, started] of [[{ id: alice.id } as Who, true], [{ id: alice.id } as Who, false], [by(lead), true]] as const) {
    const id = await made(h, { assigned: bot, reviewer: low }, boss);
    if (started) await h.call("tasks.transition", { taskId: id, to: "doing" }, maker);
    await h.call("tasks.assign", { taskId: id, slot: "assigned", to: bot2 }, boss);
    await h.call("tasks.assign", { taskId: id, slot: "reviewer", to: bot }, boss);
    await h.call("tasks.transition", { taskId: id, to: "in_review" }, helper);
    assert.equal(await setDone(h, id, maker), "self_review", "it did the first part");
    await h.call("tasks.assign", { taskId: id, slot: "reviewer", to: low }, boss);
    assert.equal(await setDone(h, id, by(low)), "self_review", "its helper is no other pair of eyes");
    assert.equal(await setDone(h, id, { ...by(low), approvedBy: alice.id } as Who), "went through", "a person said yes");
  }
});

test("an agent that took a role's work, or did a person's work for them, does not approve it", async () => {
  const h = harness({ authorize: () => true, calls: { "agents.get": () => ({ agent: {} }) } });
  const boss: Who = { id: owner.id };
  for (const assigned of [support, alice]) {
    const id = await made(h, { assigned, reviewer: cara }, boss);
    await h.call("tasks.transition", { taskId: id, to: "doing" }, maker);
    await h.call("tasks.transition", { taskId: id, to: "in_review" }, maker);
    await h.call("tasks.assign", { taskId: id, slot: "assigned", to: bob }, boss);
    await h.call("tasks.assign", { taskId: id, slot: "reviewer", to: bot }, boss);
    assert.equal(await setDone(h, id, as(bot, { actingFor: owner.id })), "self_review", assigned.id);
  }
});

test("an agent does not approve in the name of the person who should look", async () => {
  const h = madeBy({ [bot.id]: undefined, [bot2.id]: undefined });
  for (const slot of ["reviewer", "approver"]) {
    const id = await made(h, { assigned: bot, [slot]: alice }, { id: owner.id });
    await h.call("tasks.transition", { taskId: id, to: slot === "reviewer" ? "in_review" : "awaiting_approval" }, as(bot, { actingFor: owner.id }));
    assert.equal(await setDone(h, id, helper), "self_review", slot);
    assert.equal(await approve(h, id, helper), "self_review", slot);
    assert.equal(await setDone(h, id, { ...helper, approvedBy: alice.id } as Who), "went through", "that person said yes");
  }
});

test("nor after passing the person's request on to itself", async () => {
  const h = harness({ calls: { "notifications.delegate.resolve": () => ({}) } });
  const boss: Who = { id: owner.id };
  const asked = await made(h, { kind: "approve", assigned: alice }, boss);
  assert.equal(await why(h.call("tasks.delegate", { taskId: asked, to: bot2 }, helper)), "self_review");
  const work = await made(h, { assigned: bot, reviewer: bob, approver: alice }, { id: alice.id });
  for (const slot of ["reviewer", "approver"]) for (const to of [bot2, null]) assert.equal(await why(h.call("tasks.assign", { taskId: work, slot, to }, helper)), "self_review", slot);
  assert.equal(await why(h.call("tasks.assign", { taskId: work, slot: "reviewer", to: cara }, helper)), "went through", "another person");
  assert.equal(await why(h.call("tasks.delegate", { taskId: asked, to: bot2 }, { ...helper, approvedBy: alice.id } as Who)), "went through", "that person said yes");
});

test("an automation that runs as itself does not approve what it, or an agent, asked for", async () => {
  const h = harness();
  const robot = { kind: "automation" as const, id: "aut_daily" };
  const run = { ...robot } as unknown as Who;
  const id = await made(h, { kind: "review", assigned: robot }, run);
  assert.equal(await approve(h, id, run), "self_review", "its own");
  const other = await made(h, { kind: "review", assigned: robot }, maker);
  assert.notEqual(await approve(h, other, run), "went through", "an agent's");
  assert.equal((await h.call("tasks.get", { taskId: other }, maker)).task.state, "in_review");
});

test("an agent whose record says nothing, or that comes from more than ten others, does not approve", async () => {
  const gone = harness({ calls: { "agents.get": () => ({}) } });
  const first = await reviewed(gone, { assigned: bot, reviewer: lead }, by(lead), maker);
  assert.equal(await setDone(gone, first, by(lead)), "self_review", "no record");
  const line = Array.from({ length: 13 }, (_, i) => `agt_line${i}`);
  const deep = madeBy({ [bot.id]: undefined, ...Object.fromEntries(line.map((id, i) => [id, line[i + 1]])) });
  const second = await reviewed(deep, { assigned: bot, reviewer: agt(line[0]!) }, { id: alice.id }, maker);
  assert.equal(await setDone(deep, second, by(agt(line[0]!))), "self_review", "too many makers above it");
});
