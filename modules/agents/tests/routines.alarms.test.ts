// agents: an alarm is a watcher on something other than a chat: mail arriving in a mailbox, or a server check going down.
// @reads /modules/agents/migrations/0001_agents.sql
// @reads /modules/agents/migrations/0002_routine_watch.sql
import test from "node:test";
import assert from "node:assert/strict";
import { handlers, consumers } from "../impl.ts";
import { assertEventsConform, contractErrors, failure, harness } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";

type Got = { routines: { routineId: string; kind?: string; watch?: unknown; enabled: boolean }[]; agent: { agentId: string }; routine: { routineId: string; kind?: string; watch?: unknown; nextRunAt?: number; enabled: boolean } };
const h = handlers as unknown as Record<string, (ctx: Harness["ctx"], input: unknown) => Promise<Got>>;
let n = 0;
const call = async (hn: Harness, cap: string, input: Record<string, unknown>): Promise<Got> => {
  assert.deepEqual(contractErrors(cap, "in", input), [], `${cap}: input`);
  const out = await h[cap]!(hn.ctx, input);
  assert.deepEqual(contractErrors(cap, "out", out), [], `${cap}: output`);
  return out;
};
const BOX = "mbx_support";
/** who may see what, as the host would answer; a test takes it away */
type Rights = { mailbox: boolean; health: boolean };
async function setup() {
  const hn = harness();
  const rights: Rights = { mailbox: true, health: true };
  hn.ctx.mailboxSees = async (_who, id) => rights.mailbox && id === BOX;
  hn.ctx.healthSees = async () => rights.health;
  hn.world.answer("runs.start", () => ({ runId: "run_a" + ++n }));
  const agent = (await call(hn, "agents.create", { name: "Scout", role: "Use me to watch.", idempotencyKey: `a${++n}` })).agent;
  hn.clear();
  return { hn, rights, id: agent.agentId as string };
}
const save = (hn: Harness, id: string, watch: Record<string, unknown>, over: Record<string, unknown> = {}) =>
  call(hn, "agents.routine.save", {
    agentId: id,
    title: "Alarm",
    kind: "watch",
    watch,
    prompt: "Look.",
    idempotencyKey: `b${++n}`,
    ...over,
  });
const fire = (hn: Harness, event: unknown) =>
  (consumers["agents.alarms"].run as (c: Harness["ctx"], e: unknown) => Promise<string[]>)(hn.ctx, event);
const mail = (over: Record<string, unknown> = {}) => ({
  id: `evt_${++n}`,
  name: "mail.received",
  payload: { mailboxId: BOX, mailThreadId: "mth_1", messageId: `eml_${n}`, ...over },
});
const health = (key: string, to: string) => ({ id: `evt_${++n}`, name: "health.changed", payload: { key, from: "healthy", to } });
/** past the pause between two starts of one alarm */
const later = (hn: Harness) => {
  const at = hn.ctx.now() + 6 * 60_000;
  hn.ctx.now = () => at;
};

test("mail arriving in the watched mailbox starts one run for its owner, told which message and nothing of it", async () => {
  const { hn, id } = await setup();
  const { routine } = await save(hn, id, { on: "mail", mailboxId: BOX });
  assert.deepEqual([routine.kind, routine.watch, routine.nextRunAt], ["watch", { on: "mail", mailboxId: BOX }, undefined]);
  assert.equal((await fire(hn, mail({ mailboxId: "mbx_other" }))).length, 0);
  const event = mail();
  assert.equal((await fire(hn, event)).length, 1);
  const started = hn.world.calls.filter((c) => c.cap === "runs.start").at(-1)!;
  assert.deepEqual((started.input as { trigger: unknown }).trigger, { mailboxId: BOX, mailId: event.payload.messageId });
  const sent = { ...(started.input as object), idempotencyKey: started.opts!.idempotencyKey };
  assert.deepEqual(contractErrors("runs.start", "in", sent), [], "what the alarm sends is a valid runs.start input");
  assert.deepEqual(assertEventsConform(hn), []);
  // mail a machine sent never wakes it: two machines answering each other do not stop
  later(hn);
  assert.equal((await fire(hn, mail({ auto: true }))).length, 0);
});

test("many mails at once start one run, and the next one after the pause starts another", async () => {
  const { hn, id } = await setup();
  await save(hn, id, { on: "mail", mailboxId: BOX });
  assert.equal((await fire(hn, mail())).length, 1);
  assert.equal((await fire(hn, mail())).length, 0);
  later(hn);
  assert.equal((await fire(hn, mail())).length, 1);
});

test("a server check going down wakes its alarm, and coming back or another check does not", async () => {
  const { hn, id } = await setup();
  const { routine } = await save(hn, id, { on: "health", check: "backups" });
  assert.deepEqual(routine.watch, { on: "health", check: "backups" });
  assert.equal((await fire(hn, health("disk", "down"))).length, 0);
  assert.equal((await fire(hn, health("backups", "healthy"))).length, 0);
  assert.equal((await fire(hn, health("backups", "degraded"))).length, 0);
  assert.equal((await fire(hn, health("backups", "down"))).length, 1);
  // one for any check
  const any = (await save(hn, id, { on: "health" }, { title: "Any" })).routine;
  assert.deepEqual(any.watch, { on: "health" });
  assert.equal((await fire(hn, health("disk", "down"))).length, 1);
});

test("an alarm on something its owner may not see is not saved, and stops starting once they lose it", async () => {
  const { hn, rights, id } = await setup();
  rights.mailbox = false;
  rights.health = false;
  assert.equal(await failure(() => save(hn, id, { on: "mail", mailboxId: BOX })), "validation.not_found");
  assert.equal(await failure(() => save(hn, id, { on: "health" })), "validation.not_found");
  assert.equal((await call(hn, "agents.routines.list", { agentId: id })).routines.length, 0);
  rights.mailbox = true;
  rights.health = true;
  const m = (await save(hn, id, { on: "mail", mailboxId: BOX })).routine;
  await save(hn, id, { on: "health" }, { title: "Checks" });
  rights.mailbox = false;
  rights.health = false;
  assert.equal((await fire(hn, mail())).length, 0);
  assert.equal((await fire(hn, health("disk", "down"))).length, 0);
  // and can still be switched off
  const off = (await save(hn, id, { on: "mail", mailboxId: BOX }, { routineId: m.routineId, enabled: false })).routine;
  assert.equal(off.enabled, false);
});

test("a server that cannot say who may see what saves no alarm", async () => {
  const { hn, id } = await setup();
  delete (hn.ctx as { mailboxSees?: unknown }).mailboxSees;
  assert.equal(await failure(() => save(hn, id, { on: "mail", mailboxId: BOX })), "validation.not_found");
});

test("an alarm switched off or taken away starts nothing", async () => {
  const { hn, id } = await setup();
  const { routine } = await save(hn, id, { on: "mail", mailboxId: BOX });
  await call(hn, "agents.routine.delete", { agentId: id, routineId: routine.routineId, idempotencyKey: `r${++n}` });
  assert.equal((await fire(hn, mail())).length, 0);
});
