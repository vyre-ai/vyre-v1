// The name of an Automation leaves it: in a notice, on a Run, in an event, in the list of what a person leaves behind. What an agent had read for that name leaves it only for whoever may open that.
import test from "node:test";
import assert from "node:assert/strict";
import { forgetRead } from "../../../host/src/seams/answer-kept.ts";
import { clearReads, noteRead } from "../../../host/src/seams/answer-reads.ts";
import { type H, made, nodesOf, on, save, scout } from "../fixtures/agent-wrote.ts";
import { harness } from "../fixtures/db.ts";
import { admin, alice, bob, engine } from "../fixtures/seed.ts";
import { consumers, hostCalls } from "../impl.ts";
import { BURST_LIMIT, consumeEvent, overBurst, resetBursts } from "../handlers/triggers.ts";
import { noteHandedOn, tellNewOwners } from "../handed-task.ts";
import { getAutomation } from "../projections.ts";
import { noteMissed } from "../schedule/missed.ts";

type T = { after: (f: () => void) => void };
const task = { type: "task", id: "tsk_closed" };
const NAME = "Pay 310k";

/** An agent named it from Alice's task, which Bob may not open. The admin turned it on, so it runs without a yes from Alice. */
async function world(t: T, open = false): Promise<{ h: H; id: string }> {
  let closed = false;
  const calls = { "tasks.create": () => ({ task: { id: "tsk_note" } }), "access.principals.get": () => ({ principal: { name: "Alice" } }) };
  const h = harness({ authorize: () => true, closed: (who, r) => closed && r.type === "task" && who === bob.id, calls });
  const forget = (): void => {
    clearReads("thr_1", "agt_scout", alice.id);
    forgetRead("thr_1", "agt_scout", task);
    resetBursts();
  };
  t.after(forget);
  noteRead({ thread: "thr_1", agent: "agt_scout", asker: alice.id, resource: task });
  const id = await made(h, scout, { ...nodesOf(save("a", "x@acme.test")), name: NAME }, null);
  await h.call("automations.promote", { automationId: id, confirm: true }, alice);
  forget();
  closed = !open;
  await on(h, id, admin);
  return { h, id };
}
const fire = async (h: H, id: string, n: number): Promise<string> =>
  (await h.call("automations.fire", { automationId: id, trigger: "record_change", eventId: `evt_n${n}`, payload: { recordId: "rec_1" }, depth: 0 }, engine)).runId as string;
const sent = (h: H, cap: string): string => JSON.stringify(h.calls.filter((c) => c.cap === cap).map((c) => c.input));

/** Each way out: what it tells, as text. */
const OUT: Record<string, (h: H, id: string) => Promise<string>> = {
  "the name of a Run": async (h, id) => {
    await fire(h, id, 1);
    return sent(h, "runs.start");
  },
  "the event of one that failed": async (h, id) => {
    const runId = await fire(h, id, 1);
    await h.consumer(engine, async (ctx) => consumers["automations.trouble"].run(ctx as never, { name: "run.failed", payload: { runId, code: "x" } }));
    return JSON.stringify(h.events.map((e) => e.payload.name));
  },
  "the event of a planned time that passed": async (h, id) => {
    await h.consumer(engine, async (ctx) => noteMissed(ctx, getAutomation(ctx, id), [{ plan: "p", times: [h.now()], reason: "late" }]));
    return JSON.stringify(h.events.filter((e) => e.name === "automation.time_missed").map((e) => e.payload.name));
  },
  "the notice that it runs as somebody else": async (h, id) => {
    await h.call("automations.set_enabled", { automationId: id, enabled: false }, admin);
    h.calls.length = 0;
    await on(h, id, { id: "usr_carol" }); // not Alice: her yes opens the name for everybody
    return sent(h, "tasks.create");
  },
  "the notice that too much started it": async (h, id) => {
    for (let i = 0; i < BURST_LIMIT; i++) overBurst(id, h.now());
    await h.consumer(engine, (ctx) => consumeEvent(ctx, { id: "evt_many", type: "record.updated", payload: { type: "contact", recordId: "rec_1", changed: { status: "active" } } }));
    return sent(h, "tasks.create");
  },
  "the task for its new owner": async (h, id) => {
    h.db.run("UPDATE automations_defs SET owner_id = ?, status = 'paused' WHERE id = ?", bob.id, id);
    await h.consumer(engine, async (ctx) => {
      noteHandedOn(ctx, getAutomation(ctx, id), alice.id, bob.id, true);
      await tellNewOwners(ctx);
    });
    return sent(h, "tasks.create");
  },
  "the list of what a person leaves behind": async (h) => JSON.stringify(await hostCalls["automations.owned_by"](h.ctxFor(null, bob) as never, { person: alice.id })),
  "the reason of a copy": async (h, id) => {
    const copy = (await h.call("automations.make_personal_copy", { automationId: id, name: "Mine" }, admin)).automation.id as string;
    return JSON.stringify((h.db.all("SELECT reason FROM automations_versions WHERE automation_id = ?", copy) as { reason: string }[]).map((r) => r.reason));
  },
};

for (const [what, tell] of Object.entries(OUT)) {
  test(`${what} says the name to those who may open its source, and hides it from the rest`, async (t) => {
    const open = await world(t, true);
    assert.match(await tell(open.h, open.id), /310k/, "nothing is closed");
    const shut = await world(t);
    const told = await tell(shut.h, shut.id);
    assert.notEqual(told, "[]", "it is still told");
    assert.doesNotMatch(told, /310k/);
  });
}

test("a name nobody had read anything for is never hidden", async (t) => {
  const { h } = await world(t);
  const id = await made(h, alice, { ...nodesOf(save("a", "x@acme.test")), name: "Weekly letter" });
  await fire(h, id, 2);
  assert.match(sent(h, "runs.start"), /Weekly letter/);
});

test("the log keeps no name of one that was made or copied, and not how many planned times passed or when", async (t) => {
  // who may open an Automation may read its old events too, so an event of a personal one is read by everybody once it is shared
  const { h, id } = await world(t);
  await made(h, alice, { ...nodesOf(save("a", "x@acme.test")), name: "Weekly letter" }, null);
  const births = h.events.filter((e) => e.name === "automation.created"); // h.events holds the last call only
  await h.call("automations.make_personal_copy", { automationId: id, name: "Mine" }, admin);
  births.push(...h.events.filter((e) => e.name === "automation.created"));
  assert.deepEqual(births.map((e) => Object.keys(e.payload).sort()), [["automationId", "kind"], ["automationId", "kind"]]);
  await h.consumer(engine, async (ctx) => noteMissed(ctx, getAutomation(ctx, id), [{ plan: "p", times: [h.now()], reason: "late" }]));
  const missed = h.events.filter((e) => e.name === "automation.time_missed").map((e) => e.payload);
  assert.equal(missed.length, 1);
  assert.deepEqual(["count", "lastAt"].filter((k) => k in missed[0]!), []);
});
