// agents: a watcher on something happening (a file lands in a folder, a record changes, a task is done), with the same rights and loop guards as the other watchers.
// @reads /modules/agents/migrations/0001_agents.sql
// @reads /modules/agents/migrations/0002_routine_watch.sql
import test from "node:test";
import assert from "node:assert/strict";
import { handlers, consumers } from "../impl.ts";
import { assertEventsConform, contractErrors, failure, harness } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";

type Got = { agent: { agentId: string }; routine: { routineId: string; kind?: string; watch?: unknown; nextRunAt?: number; enabled: boolean } };
const h = handlers as unknown as Record<string, (ctx: Harness["ctx"], input: unknown) => Promise<Got>>;
let n = 0;
const call = async (hn: Harness, cap: string, input: Record<string, unknown>): Promise<Got> => {
  assert.deepEqual(contractErrors(cap, "in", input), [], `${cap}: input`);
  const out = await h[cap]!(hn.ctx, input);
  assert.deepEqual(contractErrors(cap, "out", out), [], `${cap}: output`);
  return out;
};
async function setup() {
  const hn = harness();
  const shut = new Set<string>();
  hn.ctx.mayAll = (_people, _action, r) => !shut.has(String(r.id));
  const seat = hn.ctx as unknown as { recordFieldGate?: unknown; readsChat?: unknown };
  seat.recordFieldGate = async (_who: string, _type: string, id: string) => (shut.has(id) ? null : () => true);
  seat.readsChat = () => true;
  hn.world.answer("runs.start", () => ({ runId: "run_a" + ++n }));
  const agent = (await call(hn, "agents.create", { name: "Scout", role: "Use me to watch.", idempotencyKey: `a${++n}` })).agent;
  hn.clear();
  return { hn, shut, id: agent.agentId as string };
}
const save = (hn: Harness, id: string, watch: Record<string, unknown>, over: Record<string, unknown> = {}) =>
  call(hn, "agents.routine.save", { agentId: id, title: "Watch", kind: "watch", watch: { on: "happening", ...watch }, prompt: "Look.", idempotencyKey: `b${++n}`, ...over });
const fire = (hn: Harness, name: string, payload: Record<string, unknown>, more: Record<string, unknown> = {}) =>
  (consumers["agents.news"]!.run as (c: Harness["ctx"], e: unknown) => Promise<string[]>)(hn.ctx, { id: `evt_${++n}`, name, payload, ...more });
const started = (hn: Harness) => hn.world.calls.filter((c) => c.cap === "runs.start");
const later = (hn: Harness) => {
  const at = hn.ctx.now() + 6 * 60_000;
  hn.ctx.now = () => at;
};
const FOLDER = "fld_intake";
const file = (folderId = FOLDER, fileId = "fil_1") => ({ fileId, folderId, name: "a.pdf", kind: "pdf", by: "usr_x" });

test("a file landing in the watched folder starts one run, told which file and nothing of it", async () => {
  const { hn, id } = await setup();
  const { routine } = await save(hn, id, { event: "file.created", where: { folderId: FOLDER } });
  assert.deepEqual([routine.kind, routine.watch, routine.nextRunAt], ["watch", { on: "happening", event: "file.created", where: { folderId: FOLDER } }, undefined]);
  assert.equal((await fire(hn, "file.created", file("fld_other"))).length, 0);
  assert.equal((await fire(hn, "file.version_added", { fileId: "fil_1", n: 2, by: "usr_x" })).length, 0);
  assert.equal((await fire(hn, "file.created", file())).length, 1);
  const s = started(hn).at(-1)!;
  assert.deepEqual((s.input as { trigger: unknown }).trigger, { event: "file.created", thingType: "file", thingId: "fil_1" });
  assert.deepEqual(contractErrors("runs.start", "in", { ...(s.input as object), idempotencyKey: s.opts!.idempotencyKey }), []);
  assert.deepEqual(assertEventsConform(hn), []);
});

test("a change to the watched record starts it, and another record does not", async () => {
  const { hn, id } = await setup();
  await save(hn, id, { event: "record.updated", where: { type: "contact", recordId: "rec_1" } });
  assert.equal((await fire(hn, "record.updated", { recordId: "rec_2", type: "contact", fields: {}, version: 2 })).length, 0);
  assert.equal((await fire(hn, "record.updated", { recordId: "rec_1", type: "contact", fields: {}, quiet: true, version: 2 })).length, 0);
  assert.equal((await fire(hn, "record.updated", { recordId: "rec_1", type: "contact", fields: {}, version: 3 })).length, 1);
  assert.deepEqual((started(hn).at(-1)!.input as { trigger: unknown }).trigger, { event: "record.updated", thingType: "record", thingId: "rec_1", recordType: "contact" });
});

test("a task being done starts it; an approval that is done does not", async () => {
  const { hn, id } = await setup();
  await save(hn, id, { event: "task.completed" });
  assert.equal((await fire(hn, "task.completed", { taskId: "tsk_1", kind: "approval" })).length, 0);
  assert.equal((await fire(hn, "task.completed", { taskId: "tsk_1", kind: "work" })).length, 1);
});

test("its own work, any routine's or automation's work, and a guest's work never wake it", async () => {
  const { hn, id } = await setup();
  await save(hn, id, { event: "file.created" });
  assert.equal((await fire(hn, "file.created", file(), { byAgent: { agentId: id } })).length, 0, "the agent's own change");
  assert.equal((await fire(hn, "file.created", file(), { runId: "run_x" })).length, 0, "a step of a Run");
  assert.equal((await fire(hn, "file.created", file(), { byRoutine: true })).length, 0, "a routine's chat");
  assert.equal((await fire(hn, "file.created", file(), { outsider: true })).length, 0, "a guest");
  assert.equal((await fire(hn, "file.created", file(), { byAgent: { agentId: "agt_other" } })).length, 1, "another agent asked by a person");
  assert.equal((await fire(hn, "file.created", file())).length, 0, "at most once in five minutes");
  later(hn);
  assert.equal((await fire(hn, "file.created", file())).length, 1);
});

test("news its owner may not open starts nothing, asked each time; and it can not be saved for a thing they can not open", async () => {
  const { hn, shut, id } = await setup();
  await save(hn, id, { event: "file.created" });
  await save(hn, id, { event: "record.updated", where: { type: "contact" } }, { title: "Rec" });
  shut.add("fil_secret");
  shut.add("rec_secret");
  assert.equal((await fire(hn, "file.created", file(FOLDER, "fil_secret"))).length, 0);
  assert.equal((await fire(hn, "record.updated", { recordId: "rec_secret", type: "contact", fields: {}, version: 2 })).length, 0);
  shut.add("fld_secret");
  shut.add("rec_1");
  assert.equal(await failure(() => save(hn, id, { event: "file.created", where: { folderId: "fld_secret" } })), "validation.not_found");
  assert.equal(await failure(() => save(hn, id, { event: "record.updated", where: { type: "contact", recordId: "rec_1" } })), "validation.not_found");
});

test("a wrong watch says what to do next", async () => {
  const { hn, id } = await setup();
  const says = async (watch: Record<string, unknown>) =>
    save(hn, id, watch).then(
      () => "saved",
      (e) => `${String(e)} ${JSON.stringify(e)}`,
    );
  assert.match(await says({}), /watch\.event.*file\.created/);
  assert.match(await says({ event: "file.creatd" }), /Did you mean .*file\.created/);
  assert.match(await says({ event: "vault.requested" }), /can not start a routine/);
  assert.match(await says({ event: "file.created", where: { colour: "red" } }), /does not carry .*colour.*folderId/);
  assert.match(await says({ event: "record.updated" }), /where\.type or where\.recordId/);
  assert.match(await says({ event: "record.updated", where: { recordId: "rec_1" } }), /where\.type/);
});

test("a meeting starting soon wakes it for its owner's calendar, never for somebody else's private one, nor for a meeting it booked itself", async () => {
  const { hn, id } = await setup();
  const { routine } = await save(hn, id, { event: "calendar_event.starting_soon" });
  const owner = (routine as unknown as { ownerId: string }).ownerId;
  const soon = (more: Record<string, unknown>) => ({ eventId: "cev_1", calendarId: "cld_1", startsAt: 1, minutes: 15, private: true, ownerId: owner, ...more });
  assert.equal((await fire(hn, "calendar_event.starting_soon", soon({ ownerId: "usr_other" }))).length, 0);
  assert.equal((await fire(hn, "calendar_event.starting_soon", soon({ minutes: 60 }))).length, 0, "the default lead is 15");
  assert.equal((await fire(hn, "calendar_event.starting_soon", soon({ bookedByAgentId: id }))).length, 0);
  assert.equal((await fire(hn, "calendar_event.starting_soon", soon({}))).length, 1);
  assert.deepEqual((started(hn).at(-1)!.input as { trigger: unknown }).trigger, { event: "calendar_event.starting_soon", thingType: "calendar_event", thingId: "cev_1" });
});
