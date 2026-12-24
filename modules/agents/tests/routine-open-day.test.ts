// A daily routine never loses a day because the server stopped while it started one. The wake moves on the moment it makes a fire, so the routine's own next time can be past a fire that is still open:
// that fire still starts its Run. A time that somebody else already started, or that is from before the routine's time was set, starts nothing.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers, periodic } from "../impl.ts";
import { harness } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";
import { markRoutineRan, routineBy } from "../projections.ts";

/** What the calls of these tests answer; each answers its own part. */
interface Said {
  agent: { agentId: string };
  routine: { routineId: string };
  started: boolean;
  runId?: string;
}
const h = handlers as unknown as Record<string, (ctx: Harness["ctx"], input: object) => Promise<Said>>;
const svc = { kind: "service" as const, id: "svc_host" };
const MIN = 60_000;
const DAY = 24 * 60 * MIN;

async function daily() {
  const hn = harness();
  const keys: string[] = [];
  hn.world.answer("runs.start", (i: { idempotencyKey: string }) => {
    if (!keys.includes(i.idempotencyKey)) keys.push(i.idempotencyKey);
    return { runId: `run_${keys.indexOf(i.idempotencyKey) + 1}` };
  });
  const { agentId } = (await h["agents.create"]!(hn.ctx, { name: "Daily", role: "Says hi.", idempotencyKey: "c" }))
    .agent;
  const input = { agentId, title: "Digest", cron: "0 9 * * *", prompt: "Say hi." };
  const id: string = (await h["agents.routine.save"]!(hn.ctx, { ...input, idempotencyKey: "r" })).routine.routineId;
  const next = (): number => routineBy(hn.db, id)!.nextRunAt!;
  return {
    hn,
    id,
    keys,
    next,
    save: (over: object) =>
      h["agents.routine.save"]!(hn.ctx, { ...input, routineId: id, idempotencyKey: "e", ...over }),
    fire: (due: number) => h["agents.routine.fire"]!(hn.as(svc), { routineId: id, dueKey: String(due) }),
    reconcile: () => periodic["agents.routines_wake_sync"].run(hn.as(svc)),
    to: (at: number) => hn.advance(at - hn.clock.t),
    wakeAt: (at: number) => ([...hn.world.wakes.values()][0]!.nextAt = at),
    told: () => hn.named("agent.routine_run_started").length,
  };
}

test("a start that is still open after a long stop is made, also when the routine's time was already brought to the next day", async () => {
  const d = await daily();
  const due = d.next();
  d.wakeAt(due + DAY); // the wake made its fire and went on; the server stopped before the Run
  d.to(due + 40 * MIN);
  await d.reconcile();
  assert.equal(d.next(), due + DAY, "the time shown is the next day's");
  assert.deepEqual(await d.fire(due), { started: true, runId: "run_1" });
  assert.deepEqual(d.keys, [`routine:${d.id}:${due}`]);
  assert.equal(d.told(), 1);
  assert.equal(d.next(), due + DAY);
});

test("two days that wait together are both started, in either order, and told once each", async () => {
  for (const second of [0, 1]) {
    const d = await daily();
    const due = d.next();
    d.wakeAt(due + 2 * DAY);
    d.to(due + DAY + MIN);
    const order = second ? [due + DAY, due] : [due, due + DAY];
    for (const x of order) assert.equal((await d.fire(x)).started, true, `day ${(x - due) / DAY + 1}`);
    assert.equal(d.keys.length, 2);
    // asked again because the answers were lost: the same Runs, nobody is told twice
    assert.deepEqual(await d.fire(order[0]!), { started: true, runId: "run_1" });
    assert.deepEqual(await d.fire(order[1]!), { started: true, runId: "run_2" });
    assert.equal(d.told(), 2);
  }
});

test("a stop right after a start is saved, before the time is taken from the wake, loses no other open day", async () => {
  const d = await daily();
  const due = d.next();
  d.wakeAt(due + 2 * DAY);
  d.to(due + DAY + MIN);
  const get = d.hn.world.handlers["scheduler.get"]!;
  d.hn.world.answer("scheduler.get", () => {
    throw new Error("stopped");
  });
  await d.fire(due);
  d.hn.world.answer("scheduler.get", get);
  assert.equal((await d.fire(due + DAY)).started, true);
  assert.equal(d.keys.length, 2);
});

test("the routine's time moves while its Run is being made: the start is still told, once", async () => {
  const d = await daily();
  const due = d.next();
  d.wakeAt(due + DAY);
  d.to(due + 40 * MIN);
  d.hn.world.answer("runs.start", async () => {
    await d.reconcile();
    return { runId: "run_slow" };
  });
  assert.deepEqual(await d.fire(due), { started: true, runId: "run_slow" });
  assert.equal(d.told(), 1);
  await d.fire(due);
  assert.equal(d.told(), 1);
});

test("a time an older Vyre already started, or from before the person changed the hour, starts nothing", async () => {
  const old = await daily();
  const due = old.next();
  old.to(due + MIN);
  markRoutineRan(old.hn.db, old.id, old.hn.clock.t); // an older build's tick: it started the Run itself and moved the time
  old.wakeAt(due + 2 * DAY);
  old.to(due + DAY + 40 * MIN);
  await old.reconcile();
  assert.equal((await old.fire(due)).started, false, "it was started already");
  assert.equal((await old.fire(due + DAY)).started, true, "the day after it was not");
  const edited = await daily();
  const was = edited.next();
  await edited.save({ cron: "0 11 * * *" });
  assert.equal((await edited.fire(was)).started, false);
  assert.equal(edited.keys.length, 0);
});

test("what an earlier version wrote about the last start is still read", async () => {
  const d = await daily();
  const due = d.next();
  d.hn.db.run(
    "INSERT INTO agents_meta (key, value) VALUES (?, ?)",
    `routine-fired:${d.id}`,
    JSON.stringify({ due: String(due), runId: "run_old" }),
  );
  assert.deepEqual(await d.fire(due), { started: true, runId: "run_old" });
  assert.equal(d.keys.length, 0);
});

test("an older Vyre ran for a day in between: the day it started is not started again", async () => {
  const d = await daily();
  const due = d.next();
  d.to(due + MIN);
  d.wakeAt(due + DAY);
  assert.equal((await d.fire(due)).started, true);
  d.to(due + DAY + MIN);
  markRoutineRan(d.hn.db, d.id, d.hn.clock.t); // the older build started this day and wrote down nothing about it
  assert.equal((await d.fire(due + DAY)).started, false);
  assert.equal(d.keys.length, 1);
});

test("the same start asked for twice at once is told once", async () => {
  const d = await daily();
  const due = d.next();
  d.to(due + MIN);
  d.wakeAt(due + DAY);
  let asked = 0;
  let second: unknown;
  d.hn.world.answer("runs.start", async () => {
    if (++asked === 1) second = await d.fire(due); // while the first one still waits for its Run
    return { runId: "run_1" };
  });
  assert.deepEqual(await d.fire(due), { started: true, runId: "run_1" });
  assert.deepEqual(second, { started: true, runId: "run_1" });
  assert.equal(d.told(), 1);
});

test("a start from weeks ago, no longer remembered by name, is not made again", async () => {
  const d = await daily();
  const due = d.next();
  for (let day = 0; day < 25; day++) {
    d.to(due + day * DAY + MIN);
    d.wakeAt(due + (day + 1) * DAY);
    assert.equal((await d.fire(due + day * DAY)).started, true, `day ${day + 1}`);
  }
  assert.equal((await d.fire(due)).started, false);
  assert.equal(d.keys.length, 25);
});

/** Vyre keeps what a start was asked with, and refuses the same key with anything else (kernel/src/idempotency). `cut` stops the server after it kept that. */
function repeatRule(d: Awaited<ReturnType<typeof daily>>) {
  const kept = new Map<string, string>();
  const asked: { key: string; owner: string }[] = [];
  const stop = { now: true };
  d.hn.world.answer("runs.start", (i: { idempotencyKey: string; owner: string }) => {
    const had = kept.get(i.idempotencyKey);
    if (had !== undefined && had !== JSON.stringify(i))
      throw new Error("That key was already used with different input.");
    kept.set(i.idempotencyKey, JSON.stringify(i));
    asked.push({ key: i.idempotencyKey, owner: i.owner });
    if (stop.now) throw new Error("the server stopped");
    return { runId: `run_${[...kept.keys()].indexOf(i.idempotencyKey) + 1}` };
  });
  return { asked, stop };
}

for (const [what, over] of [
  ["its instructions", { prompt: "Say good morning." }],
  ["its name", { title: "Morning digest" }],
  ["nothing but sent its time zone along", { tz: "UTC" }],
] as const)
  test(`the server stopped while it started the day, and the person changed ${what} before the next try: the day is still done, once`, async () => {
    const d = await daily();
    const due = d.next();
    d.wakeAt(due + DAY);
    d.to(due + MIN);
    const { asked, stop } = repeatRule(d);
    await assert.rejects(d.fire(due), /the server stopped/);
    stop.now = false;
    await d.save(over);
    assert.deepEqual(await d.fire(due), { started: true, runId: "run_1" });
    assert.deepEqual(await d.fire(due), { started: true, runId: "run_1" });
    assert.equal(new Set(asked.map((a) => a.key)).size, 1);
    assert.equal(d.told(), 1);
    assert.equal(d.next(), due + DAY);
  });

test("the routine went to somebody else before the next try: the day is started for the new owner, not for the old one", async () => {
  const d = await daily();
  const due = d.next();
  d.wakeAt(due + DAY);
  d.to(due + MIN);
  const { asked, stop } = repeatRule(d);
  await assert.rejects(d.fire(due), /the server stopped/);
  stop.now = false;
  d.hn.db.run("UPDATE agents_routine SET ownerId = ? WHERE id = ?", "usr_other", d.id);
  assert.equal((await d.fire(due)).started, true);
  assert.equal(asked.at(-1)!.owner, "usr_other");
  assert.equal(d.told(), 1);
});

test("a day that was open when the person switched the routine off, or changed its hour or its time zone, is not started, also when it was put back after", async () => {
  const off = { enabled: false };
  const later = { cron: "0 11 * * *" };
  const abroad = { tz: "America/New_York" }; // nine there is another moment
  for (const edits of [[off], [later], [abroad], [off, {}], [later, {}], [abroad, { tz: "UTC" }]]) {
    const d = await daily();
    const due = d.next();
    d.wakeAt(due + DAY);
    d.to(due + 40 * MIN); // the time shown went on to the next day, and the start is still open
    await d.reconcile();
    for (const over of edits) await d.save(over);
    assert.equal((await d.fire(due)).started, false, JSON.stringify(edits));
    assert.equal(d.keys.length, 0);
  }
});
