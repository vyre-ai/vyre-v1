// When an automation that is on ends well and its last step was an AI, there is an answer for a person: who gave it and where the job was set up. The words themselves are not in the announcement.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import { alice, create, engine, goodDefinition, node } from "../fixtures/seed.ts";
import { consumers } from "../impl.ts";
import type { Node } from "../projections.ts";

const MIRA = "agt_mira";
const think = node("think", "ai", { prompt: "Sum up the day", agentId: MIRA });
const save = node("save", "records.update", { type: "contact", recordId: "rec_abc", patch: { status: "active" } });
type Step = { step: string; state: string; attempt?: number };

/** One job with these steps, run once, and what its end announced. */
async function answered(o: { nodes?: Node[]; steps?: Step[]; on?: boolean; tryOut?: boolean; end?: string; thread?: string; space?: boolean } = {}) {
  const h = harness({
    calls: {
      "agents.get": (i) => ({ agent: { id: (i as { agentId: string }).agentId, name: "Mira" } }),
      "steps.support": () => ({ code: { available: true }, ai: { available: true } }),
      "engine.accounts.list": () => ({ accounts: [{ ref: "own", providerId: "prv_own", title: "Own", mine: true, status: "ok", usable: true }] }),
      "runs.steps": () => ({ steps: (o.steps ?? [{ step: "think", state: "succeeded" }]).map((s) => ({ attempt: 1, ...s })) }),
    },
  });
  const made = await h.call("automations.create", create({ definition: goodDefinition({ nodes: o.nodes ?? [think] }) }), alice);
  const automationId = made.automation.id as string;
  if (o.thread) h.db.run("INSERT INTO automations_made_in (automation_id, thread) VALUES (?, ?)", automationId, o.thread);
  if (o.on !== false) await h.call("automations.set_enabled", { automationId, enabled: true }, alice);
  if (o.space) h.db.run("UPDATE automations_defs SET kind = ? WHERE id = ?", "space", automationId);
  const { runId } = await h.call(o.tryOut ? "automations.test" : "automations.run", { automationId, idempotencyKey: "once" }, alice);
  await h.consumer(engine, async (ctx) => consumers["automations.trouble"].run(ctx as never, { name: o.end ?? "run.succeeded", payload: { runId } }));
  return { automationId, runId, said: h.events.filter((e) => e.name === "automation.answered").map((e) => e.payload) };
}

test("a job that ends with an AI step has an answer: the agent, the owner and the chat it was set up in", async () => {
  const { automationId, runId, said } = await answered({ thread: "thr_site" });
  assert.deepEqual(said, [{ automationId, runId, step: "think", ownerId: alice.id, shared: false, trigger: "manual", agentId: MIRA, madeIn: "thr_site" }]);
});

test("a job of the whole company is told as shared, so its answer is checked more strictly", async () => {
  assert.deepEqual((await answered({ space: true })).said.map((s) => (s as { shared: boolean }).shared), [true]);
});

test("a step after the AI took the answer on, so nothing is said twice", async () => {
  const steps = [{ step: "think", state: "succeeded" }, { step: "save", state: "succeeded" }];
  assert.deepEqual((await answered({ nodes: [{ ...think, next: ["save"] }, save], steps })).said, []);
});

test("a last step that was skipped did not take the answer on", async () => {
  const steps = [{ step: "think", state: "succeeded" }, { step: "save", state: "skipped" }];
  assert.equal((await answered({ nodes: [{ ...think, next: ["save"] }, save], steps })).said.length, 1);
});

test("a try-out, one that is off, one that failed and one without an AI step have no answer to bring", async () => {
  assert.deepEqual((await answered({ tryOut: true })).said, []);
  assert.deepEqual((await answered({ on: false })).said, []);
  assert.deepEqual((await answered({ end: "run.failed" })).said, []);
  assert.deepEqual((await answered({ nodes: [save], steps: [{ step: "save", state: "succeeded" }] })).said, []);
});
