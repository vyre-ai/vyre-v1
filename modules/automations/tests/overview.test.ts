// What the Automations list says about each one: in words what starts it and what it does, whether a model decides anything, who keeps it, and when it runs next.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import { alice, create, goodDefinition, node, NOW } from "../fixtures/seed.ts";

const HOUR = 60 * 60 * 1000;
const daily = { key: "schedule", config: { cron: "0 17 * * *", timezone: "UTC", missed: "run_once" } };
const row = async (over: Record<string, unknown>) => {
  const h = harness();
  await h.call("automations.create", create(over), alice);
  return (await h.call("automations.list", {}, alice)).automations[0];
};

test("an exact one says when and what, uses no AI and has no keeper", async () => {
  const r = await row({ definition: { triggers: [daily], nodes: [node("a", "send_email", { to: "sam@northwind.test", subject: "Hi", body: "Hi" })] } });
  assert.equal(r.when, "Every day at 5 pm");
  assert.match(r.does, /^send an email/);
  assert.equal(r.usesAi, false);
  assert.equal(r.keeper, undefined);
});

test("one with an AI step says so and is kept by the agent that step names", async () => {
  const r = await row({ definition: { triggers: [{ key: "manual" }], nodes: [node("a", "ai", { prompt: "Sort it", agentId: "agt_mira" })] } });
  assert.equal(r.usesAi, true);
  assert.equal(r.keeper, "agt_mira");
});

test("a schedule that is on carries its start times in the next 24 hours; one that is off carries none", async () => {
  const h = harness();
  const id = (await h.call("automations.create", create({ definition: { triggers: [{ key: "schedule", config: { cron: "0 */6 * * *", timezone: "UTC", missed: "skip" } }], nodes: goodDefinition().nodes } }), alice)).automation.id;
  const next = async (): Promise<number[]> => (await h.call("automations.list", {}, alice)).automations[0].next;
  assert.deepEqual(await next(), []);
  await h.call("automations.set_enabled", { automationId: id, enabled: true }, alice);
  const times = await next();
  assert.equal(times.length, 4);
  assert.ok(times.every((t) => t > NOW && t <= NOW + 24 * HOUR));
});
