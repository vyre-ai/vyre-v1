// An agent that sets a schedule says whose clock the hour is on; without it nobody is asked and nothing is saved.
import test from "node:test";
import assert from "node:assert/strict";
import { handOverRefusal, routineRefusal } from "../src/daemon/routine-refusal.ts";
import type { CtxSeed } from "../src/invoke.ts";

type Who = { principal: { kind: string; id: string }; actingFor?: string; now?: number };
const NOW = Date.UTC(2026, 11, 23, 10, 0);
const agent: Who = { principal: { kind: "agent", id: "agt_1" }, actingFor: "usr_ana", now: NOW };
const save = { agentId: "agt_1", title: "Morning", cron: "0 9 * * 1", prompt: "Hi." };
const inZone = (timezone?: string) => async (cap: string, input: unknown, person: string) => {
  if (cap !== "settings.public_of") return {};
  assert.deepEqual([input, person], [{ personId: "usr_ana" }, "usr_ana"], "only the person it acts for");
  return { timezone };
};
const said = async (input: object, seed: Who = agent, call: Parameters<typeof routineRefusal>[1] = inZone("America/New_York")): Promise<string | null> => {
  try {
    assert.equal(await routineRefusal(() => true, call)(input, seed as never), false, "it never holds a call itself");
    return null;
  } catch (e) {
    const x = e as { error?: { message?: string }; message?: string };
    return x.error?.message ?? x.message ?? "";
  }
};

test("a schedule with no time zone is refused, new or changed, and the agent hears its person is in New York", async () => {
  assert.match((await said(save))!, /time zone.*America\/New_York/);
  assert.match((await said({ ...save, routineId: "rtn_1" }))!, /time zone.*America\/New_York/);
  assert.match((await said({ ...save, enabled: false }))!, /time zone/);
  assert.match((await said(save, { ...agent, principal: { kind: "actor", id: "act_outside" } }))!, /time zone/);
});

test("a person with no zone set, or settings that cannot be read, still gets a plain refusal", async () => {
  const unread = async (): Promise<never> => {
    throw new Error("settings are away");
  };
  for (const call of [inZone(undefined), inZone("Mars/Base"), inZone("Etc/GMT+5"), unread, undefined]) {
    const words = (await said(save, agent, call))!;
    assert.match(words, /time zone/);
    assert.doesNotMatch(words, /Mars|away|Etc/);
  }
  assert.match((await said(save, { principal: agent.principal, now: NOW }))!, /time zone/);
});

test("a name that is no zone, or a fixed offset, is refused; a real zone and a watcher go on", async () => {
  for (const tz of ["Mars/Base", "+05:00", "Etc/GMT+5", "etc/gmt-5", "EST", "EST5EDT", "", 5]) assert.match((await said({ ...save, tz }))!, /time zone/, String(tz));
  assert.equal(await said({ ...save, tz: "America/New_York" }), null);
  for (const tz of ["UTC", "Etc/UTC", "US/Eastern", "America/Argentina/Buenos_Aires"]) assert.equal(await said({ ...save, tz }), null, tz);
  assert.equal(await said({ agentId: "agt_1", title: "Triage", kind: "watch", prompt: "Hi." }), null);
});

test("a one-time alarm needs no schedule and no zone; one in the past, or with a schedule too, is refused before anyone is asked", async () => {
  const once = { agentId: "agt_1", title: "Ask once more", at: NOW + 60_000, prompt: "Hi." };
  assert.equal(await said(once), null);
  assert.equal(await said({ ...once, tz: "America/New_York" }), null);
  assert.match((await said({ ...once, tz: "Mars/Base" }))!, /time zone/);
  assert.match((await said({ ...once, at: NOW - 1 }))!, /already passed/);
  assert.equal(await said({ ...once, at: NOW - 1, enabled: false }), null, "an old one can be put away switched off");
  assert.match((await said({ ...once, cron: "0 9 * * 1" }))!, /not two of them/);
});

test("an alarm absurdly far off, or on a watcher, is refused before anyone is asked", async () => {
  const once = { agentId: "agt_1", title: "Ask once more", at: NOW + 60_000, prompt: "Hi." };
  for (const at of [9e15, NOW + 11 * 365 * 86_400_000, Number.NaN, Number.POSITIVE_INFINITY]) assert.match((await said({ ...once, at }))!, /too far away/, String(at));
  assert.equal(await said({ ...once, at: NOW + 5 * 365 * 86_400_000 }), null);
  assert.match((await said({ ...once, kind: "watch" }))!, /not two of them/);
});

test("a service of the Space is not asked for a zone, and a schedule that never comes round is still refused", async () => {
  assert.equal(await said(save, { principal: { kind: "service", id: "svc_x" }, now: NOW }), null);
  assert.match((await said({ ...save, cron: "0 9 31 2 *", tz: "America/New_York" }))!, /never/);
});

// Somebody else's agent is refused before anyone is asked to approve a routine for it (lib/hold-routine.ts asks the question only after this passes).

const anas = { principal: { kind: "agent", id: "agt_ada" }, actingFor: "usr_ana", now: 1_000 } as unknown as CtxSeed;
const forBo = { agentId: "agt_of_bo", cron: "0 9 * * 1", tz: "America/New_York" };
const failing = (code: string) => async () => {
  throw { error: { code } };
};

test("an agent its person may not see is refused, and the person is the one asked about", async () => {
  const asked: unknown[] = [];
  const refuse = routineRefusal<CtxSeed>(
    () => true,
    async (cap, i, person) => {
      asked.push([cap, i, person]);
      return failing("validation.not_found")();
    },
  );
  await assert.rejects(refuse(forBo, anas), /That agent does not exist/);
  assert.deepEqual(asked, [["agents.get", { agentId: "agt_of_bo" }, "usr_ana"]]);
});

test("an agent its person may use, or a passing fault, goes on to the question", async () => {
  assert.equal(await routineRefusal<CtxSeed>(() => true, async () => ({}))(forBo, anas), false);
  assert.equal(await routineRefusal<CtxSeed>(() => true, failing("internal.error"))(forBo, anas), false);
});

test("a person who may only use the agent is not asked to approve what would be refused after their yes", async () => {
  const job = { title: "Daily", cron: "0 9 * * 1", tz: "America/New_York", prompt: "Send it." };
  const can = (most: "view" | "use") => (_s: unknown, _id: string, right: string) => right === "view" || right === most;
  const reads = async (cap: string) => (cap === "agents.routines.list" ? { routines: [{ routineId: "rtn_1", ...job, enabled: true }] } : {});
  const save = (most: "view" | "use", i: object) => routineRefusal<CtxSeed>(() => true, reads, can(most))({ agentId: "agt_of_bo", ...job, ...i }, anas);
  await assert.rejects(save("use", {}), /may not change this agent/, "a new one");
  await assert.rejects(save("use", { routineId: "rtn_1", prompt: "Else.", enabled: false }), /may not change this agent/);
  await assert.rejects(save("use", { routineId: "rtn_2", enabled: false }), /may not change this agent/, "not theirs");
  assert.equal(await save("view", { routineId: "rtn_1", enabled: false }), false, "switching off goes on");
  assert.equal(await save("use", { routineId: "rtn_1" }), false, "switching on goes on");
  await assert.rejects(save("view", { routineId: "rtn_1" }), /may not use this agent/);
  const hand = (i: object) => handOverRefusal<CtxSeed>(() => true, can("use"))({ agentId: "agt_of_bo", routineId: "rtn_1", ...i }, anas);
  assert.throws(() => hand({ to: { kind: "person", id: "usr_bo" } }), /may not change this agent/);
  assert.equal(hand({ undo: true }), false);
});

test("a saved routine whose hour does not change keeps its zone: pausing it needs none, another hour does", async () => {
  const reads = async (cap: string) => (cap === "agents.routines.list" ? { routines: [{ routineId: "rtn_1", cron: "0 9 * * 1", tz: "Asia/Karachi" }] } : {});
  const pause: { tz?: string } & object = { ...save, routineId: "rtn_1", enabled: false };
  assert.equal(await said(pause, agent, reads), null);
  assert.equal(pause.tz, "Asia/Karachi", "what is saved, and what a question shows, is the zone it has");
  assert.match((await said({ ...save, routineId: "rtn_1", cron: "0 10 * * 1" }, agent, reads))!, /time zone/);
  assert.match((await said({ ...save, routineId: "rtn_2" }, agent, reads))!, /time zone/, "not one of theirs");
});
