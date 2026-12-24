// Who set a Run off decides what it may do without a question, so every action that can start one must get it right. The list of those actions comes from the registry: a new one fails here until it has a way to be tried.
import test from "node:test";
import assert from "node:assert/strict";
import { registry } from "../../../generated/registry.ts";
import { AGENT_ORIGIN } from "../../../lib/run-origin.ts";
import { harness } from "../fixtures/db.ts";
import type { Harness } from "../fixtures/db.ts";
import { alice, create, engine, goodDefinition } from "../fixtures/seed.ts";
import type { Caller } from "../fixtures/seed.ts";
import { startRun } from "../handlers/triggers.ts";
import { consumers } from "../impl.ts";
import { findAutomation, findRunLink, saveRunLink } from "../projections.ts";
import { runDueSchedules } from "../schedule/live.ts";
import { saveCursor } from "../schedule/state.ts";

const STARTS = ["automation.run_started", "run.started", "run.retried"];
const HOUR = 3_600_000;
const agent: Caller = { id: "agt_helper", kind: "agent", actingFor: alice.id };

type Way = (h: Harness, id: string, first: string, who: Caller) => Promise<unknown>;

/** A repeat made in runs.*, as the event log hands it over: who did it, and the Run whose step did. */
const told = async (h: Harness, who: Caller | undefined, name: string, payload: Record<string, unknown>): Promise<void> => {
  const event = { name, payload, ...(who ? { actor: who.id } : {}), ...(who?.run ? { runId: who.run } : {}) };
  await h.consumer(engine, async (ctx) => consumers["automations.run_retried"].run(ctx as never, event as never));
};
const NEW = "run_repeated";

/** One way to start a Run of the automation for each action that can. */
const WAYS: Record<string, Way> = {
  "automations.run": (h, id, _first, who) => h.call("automations.run", { automationId: id }, who),
  "automations.test": (h, id, _first, who) => h.call("automations.test", { automationId: id }, who),
  "automations.retry": (h, id, first, who) => h.call("automations.retry", { automationId: id, runId: first }, who),
  "automations.replay": (h, id, first, who) =>
    h.call("automations.replay", { automationId: id, runId: first, version: "same", confirm: true }, who),
  "automations.fire": (h, id, _first, who) =>
    h.call("automations.fire", { automationId: id, trigger: "schedule", eventId: "evt_1", payload: {}, depth: 0 }, who),
  "automations.schedule_choose": async (h, id, _first, who) => {
    await h.consumer(engine, (ctx) => runDueSchedules(ctx));
    saveCursor(h.db, id, h.now() - 3 * HOUR);
    const r = await h.call("automations.schedule_choose", { automationId: id, choice: "run_first_n", n: 1 }, who);
    assert.equal(r.started.length, 1, JSON.stringify(r));
  },
  "runs.retry": (h, _id, first, who) => told(h, who, "run.retried", { runId: first, newRunId: NEW }),
  "runs.replay": (h, _id, first, who) => told(h, who, "run.started", { runId: NEW, kind: "replay", parentRun: first }),
  "runs.start": (h, _id, first, who) => told(h, who, "run.started", { runId: NEW, kind: "replay", parentRun: first }),
};
/** These start a Run that belongs to no automation, so none of an automation's steps run in it. */
const NOT_AN_AUTOMATION: Record<string, string> = { "runs.wait_for": "a wait: it has no steps" };

const schedule = goodDefinition({
  triggers: [{ key: "manual" }, { key: "schedule", config: { cron: "0 * * * *", timezone: "UTC", missed: "backfill_each_tick", lookbackMs: 24 * HOUR, cap: 9, spacingMs: 0, overlap: "queue" } }] as never,
});

/** The origin of the Run `who` starts, of an automation a person wrote and ran once. */
async function originBy(way: Way, who: Caller, before?: (h: Harness, id: string, first: string) => void): Promise<string> {
  const h = harness({ authorize: () => true });
  const id = (await h.call("automations.create", create({ definition: schedule }), alice)).automation.id as string;
  await h.call("automations.set_enabled", { automationId: id, enabled: true }, alice);
  const first = (await h.call("automations.run", { automationId: id }, alice)).runId as string;
  assert.equal(findRunLink(h.db, first)!.origin, undefined, "a person started the first Run");
  before?.(h, id, first);
  const seen = new Set(runsOf(h));
  await way(h, id, first, who);
  const fresh = runsOf(h).filter((r) => !seen.has(r));
  assert.equal(fresh.length, 1, "one new Run was started");
  return findRunLink(h.db, fresh[0]!)!.origin ?? "";
}
const runsOf = (h: Harness): string[] =>
  (h.db.all("SELECT run_id FROM automations_runs") as { run_id: string }[]).map((r) => r.run_id);
const markFirst = (h: Harness, _id: string, first: string): void =>
  saveRunLink(h.db, { ...findRunLink(h.db, first)!, origin: `${AGENT_ORIGIN}agt_other` });

const starting = registry.capabilities.filter((c) => (c.emits ?? []).some((e) => STARTS.includes(e))).map((c): string => c.name);

test("every action that can start a Run is tried here", () => {
  assert.ok(starting.length > 5, "the registry names them");
  const known = [...Object.keys(WAYS), ...Object.keys(NOT_AN_AUTOMATION)];
  assert.deepEqual(starting.filter((c) => !known.includes(c)), [], "a new action that starts a Run: say here how it is tried");
  assert.deepEqual(known.filter((c) => !starting.includes(c)), [], "no longer starts a Run: take it out");
});

for (const cap of starting.filter((c) => c in WAYS)) {
  const way = WAYS[cap]!;
  test(`${cap}: an agent's Run is an agent's, also when it repeats a person's`, async () => {
    assert.ok((await originBy(way, agent)).startsWith(AGENT_ORIGIN));
  });
  test(`${cap}: a person's Run stays a person's`, async () => {
    assert.ok(!(await originBy(way, alice)).startsWith(AGENT_ORIGIN));
  });
  test(`${cap}: a step of a Run an agent started counts as that agent's`, async () => {
    const inside: Caller = { ...alice };
    const got = await originBy(way, inside, (h, id, first) => {
      saveRunLink(h.db, { ...findRunLink(h.db, first)!, runId: "run_outer", automationId: id, origin: `${AGENT_ORIGIN}agt_other` });
      inside.run = "run_outer";
    });
    assert.ok(got.startsWith(AGENT_ORIGIN));
  });
}

for (const cap of ["automations.retry", "automations.replay", "runs.retry", "runs.replay"])
  test(`${cap}: a person who repeats an agent's Run does not make it a person's`, async () => {
    assert.equal(await originBy(WAYS[cap]!, alice, markFirst), `${AGENT_ORIGIN}agt_other`);
  });

test("a repeat that names nobody counts as an agent's", async () => {
  const nobody: Way = (h, _id, first) => told(h, undefined, "run.retried", { runId: first, newRunId: NEW });
  assert.ok((await originBy(nobody, alice)).startsWith(AGENT_ORIGIN));
});

test("a Run that comes from an agent's Run is an agent's, also when the action that starts it does not say so", async () => {
  const silent: Way = (h, id, first) =>
    h.consumer(engine, (ctx) => startRun(ctx as never, findAutomation(h.db, id)!, { trigger: "manual", payload: {}, test: false, depth: 0, parentRun: first, key: "again" } as never));
  assert.equal(await originBy(silent, alice, markFirst), `${AGENT_ORIGIN}agt_other`);
  assert.equal(await originBy(silent, alice), "", "a person's stays a person's");
});
