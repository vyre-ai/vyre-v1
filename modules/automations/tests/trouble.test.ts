// When an automation that is on fails, there is something to say once; then nothing until it has worked again or was changed.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import { alice, create, engine, goodDefinition } from "../fixtures/seed.ts";
import { consumers } from "../impl.ts";

type H = ReturnType<typeof harness>;
const make = async (h: H, on = true, thread?: string): Promise<string> => {
  const made = await h.call("automations.create", create(), alice);
  const id = made.automation.id as string;
  if (thread) h.db.run("INSERT INTO automations_made_in (automation_id, thread) VALUES (?, ?)", id, thread);
  if (on) await h.call("automations.set_enabled", { automationId: id, enabled: true }, alice);
  return id;
};
let n = 0;
const ran = async (h: H, automationId: string): Promise<string> =>
  (await h.call("automations.run", { automationId, idempotencyKey: `t${++n}` }, alice)).runId;
const ended = async (h: H, runId: string, name = "run.failed") => {
  await h.consumer(engine, async (ctx) => consumers["automations.trouble"].run(ctx as never, { name, payload: { runId, code: "turn_timeout" } }));
  return h.events.filter((e) => e.name === "automation.trouble").map((e) => e.payload);
};

test("the first failure has something to say, the next ones do not, until it has worked again", async () => {
  const h = harness();
  const id = await make(h);
  const first = await ended(h, await ran(h, id));
  assert.equal(first.length, 1);
  assert.deepEqual([first[0]!["automationId"], first[0]!["ownerId"], first[0]!["shared"], first[0]!["code"]], [id, alice.id, false, "turn_timeout"]);
  assert.deepEqual(await ended(h, await ran(h, id)), []);
  assert.deepEqual(await ended(h, await ran(h, id), "run.succeeded"), []);
  assert.equal((await ended(h, await ran(h, id))).length, 1);
});

test("one that was changed and fails again says so again", async () => {
  const h = harness();
  const id = await make(h);
  await ended(h, await ran(h, id));
  await h.call("automations.update", { automationId: id, definition: goodDefinition({ allowSelfTrigger: true }) }, alice);
  assert.equal((await ended(h, await ran(h, id))).length, 1);
});

test("one that is off stays quiet, and so does a Run that is no automation's", async () => {
  const h = harness();
  const id = await make(h, false);
  assert.deepEqual(await ended(h, await ran(h, id)), []);
  assert.deepEqual(await ended(h, "run_other"), []);
});

test("an automation made by an agent in a chat is remembered with that chat", async () => {
  const h = harness();
  const ctx = { ...h.ctxFor("automations.create", alice), thread: "thr_site" };
  const { handlers } = await import("../impl.ts");
  const made = (await (handlers as any)["automations.create"](ctx, { ...create(), idempotencyKey: "made_in" })) as { automation: { id: string } }; // standard-ok: a test calls the handler with its own ctx
  await h.call("automations.set_enabled", { automationId: made.automation.id, enabled: true }, alice);
  assert.equal((await ended(h, await ran(h, made.automation.id)))[0]!["madeIn"], "thr_site");
});

test("a try-out that fails is not the automation failing", async () => {
  const h = harness();
  const id = await make(h);
  const tried = (await h.call("automations.test", { automationId: id, idempotencyKey: "try_1" }, alice)) as { runId: string };
  assert.deepEqual(await ended(h, tried.runId), []);
  assert.equal((await ended(h, await ran(h, id))).length, 1);
});

test("the third failure in a row is said again, and the list counts each one", async () => {
  const h = harness();
  const id = await make(h);
  const row = async () => (await h.call("automations.list", {}, alice)).automations.find((a: { id: string }) => a.id === id);
  assert.equal((await ended(h, await ran(h, id)))[0]!["failures"], 1);
  assert.deepEqual(await ended(h, await ran(h, id)), []);
  assert.equal((await row()).failedInRow, 2);
  const third = await ended(h, await ran(h, id));
  assert.deepEqual([third.length, third[0]!["failures"]], [1, 3]);
  assert.deepEqual(await ended(h, await ran(h, id)), [], "a fourth is counted, not said");
  assert.equal((await row()).failedInRow, 4);
  await ended(h, await ran(h, id), "run.succeeded");
  assert.equal((await row()).failedInRow, undefined);
});
