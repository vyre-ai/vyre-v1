// A job an agent wrote may set off a second job. Writing it is not acting: the clock's round counts anew each day. An agent that runs it now is still counted.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, call, connect, hostLog, newAgent, onOrder, seededDir, standIn } from "./memory-live-kit.ts";
type Any = any;
const shift = { ms: 0 };

type World = { d: Any; log: string[]; ok: (cap: string, input: object) => Promise<Any>; chat: (k: string) => Promise<string>; settle: (max: number) => Promise<void> };
async function world(run: (w: World) => Promise<void>): Promise<void> {
  const log: string[] = [];
  const open = (async (spec: never) => {
    const s = await standIn(spec);
    return { ...s, send: (i: Any) => { log.push(JSON.stringify(i.trigger ?? {}).slice(0, 300)); return s.send(i); } };
  }) as never;
  const d: Any = await boot(seededDir(), open, undefined, { now: () => Date.now() + shift.ms });
  try {
    await connect(d);
    const ok = async (cap: string, input: object): Promise<Any> => { const r = await call(d, cap, input); assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data).slice(0, 600)}`); return r.data; };
    const agent = await newAgent(d, "Reporter");
    const chat = async (k: string): Promise<string> => (await ok("chat.start", { kind: "chat", agentIds: [agent.id], idempotencyKey: `c-${k}` })).thread.threadId;
    const settle = async (max: number): Promise<void> => {
      const end = Date.now() + 60_000;
      let seen = -1, still = 0;
      while (still < 15 && log.length < max && Date.now() < end) {
        await Promise.race([d.hooks?.pump?.(), new Promise((r) => setTimeout(r, 2000))]);
        await new Promise((r) => setTimeout(r, 100));
        still = log.length === seen ? still + 1 : 0;
        seen = log.length;
      }
    };
    await run({ d, log, ok, chat, settle });
  } catch (e) { console.error(hostLog(d).slice(0, 2500)); throw e; } finally { onOrder.clear(); await d.stop(); }
}

const heard = (log: string[], word: string): number => log.filter((l) => l.includes(word) && !/The request:|Today is/.test(l)).length;
const enable = (w: World, id: string): Promise<Any> => w.ok("automations.set_enabled", { automationId: id, enabled: true, idempotencyKey: `on-${id}` });
/** a person's job: a new contact puts a line for the agent into a chat */
const onContact = async (w: World, threadId: string, text: string): Promise<void> => {
  const definition = { triggers: [{ key: "record_change", config: { type: "contact", op: "created" } }], nodes: [{ id: "p", key: "post_message", input: { threadId, text } }] };
  await enable(w, (await w.ok("automations.create", { name: "Greet", definition, idempotencyKey: "greet" })).automation.id);
};
/** the agent writes a job that adds a contact, and a person turns it on */
const agentWrites = async (w: World, trigger: object): Promise<string> => {
  const t = await w.chat("writes");
  await w.ok("threads.set_mode", { threadId: t, mode: "auto" });
  const definition = { triggers: [trigger], nodes: [{ id: "p", key: "records.create", input: { type: "contact", fields: { name: "Daily lead" } } }] };
  onOrder.set("WRITE", `TOOL automations_create ${JSON.stringify({ name: "Made by the agent", definition, idempotencyKey: "made" })}`);
  await w.ok("chat.post", { threadId: t, body: "WRITE the job", idempotencyKey: "write" });
  await w.settle(w.log.length + 3);
  onOrder.clear();
  const mine = ((await w.ok("automations.list", {})).automations as Any[]).find((x) => x.name === "Made by the agent");
  assert.ok(mine, "the agent made no job");
  await enable(w, mine.id);
  return mine.id;
};

test("a daily job an agent wrote that sets off a second job is answered every day", { timeout: 170_000 }, () => world(async (w) => {
  shift.ms = 0;
  const b = await w.chat("daily");
  await onContact(w, b, "@Reporter FRESH contact");
  await agentWrites(w, { key: "schedule", config: { cron: "0 8 * * *", timezone: "UTC", missed: "skip" } });
  const got: number[] = [];
  for (let day = 1; day <= 6; day++) {
    const now = new Date(Date.now() + shift.ms);
    shift.ms = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 8, 0, 5) - Date.now();
    const before = heard(w.log, "FRESH");
    await w.d.hooks.runPeriodic("automations.schedule_tick");
    await w.settle(w.log.length + 1);
    got.push(heard(w.log, "FRESH") - before);
  }
  assert.deepEqual(got, Array(6).fill(1), `answers a day: ${got.join(" ")}`);
}));

test("an agent that runs that job itself, with nothing filled in, is still stopped", { timeout: 170_000 }, () => world(async (w) => {
  shift.ms = 0;
  const b = await w.chat("circle");
  await w.ok("threads.set_mode", { threadId: b, mode: "auto" });
  await onContact(w, b, "@Reporter FRESH contact");
  const id = await agentWrites(w, { key: "manual" });
  let n = 0;
  const get = Map.prototype[Symbol.iterator].bind(onOrder);
  (onOrder as Any)[Symbol.iterator] = function* () { yield* get(); yield ["FRESH", `TOOL automations_run ${JSON.stringify({ automationId: id, payload: {}, idempotencyKey: `again-${n++}` })}`]; };
  try {
    await w.ok("chat.post", { threadId: b, body: "FRESH start", idempotencyKey: "start" });
    await w.settle(30);
  } finally { delete (onOrder as Any)[Symbol.iterator]; }
  assert.ok(heard(w.log, "FRESH contact") >= 2, `the circle never began: ${heard(w.log, "FRESH contact")}`);
  assert.ok(heard(w.log, "FRESH") <= 10, `turns ${heard(w.log, "FRESH")}`);
}));
