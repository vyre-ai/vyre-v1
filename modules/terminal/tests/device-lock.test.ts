// The lock on a person's own computer: an agent works there on that person's own word, and on nothing else. The server's proof of who asked is stood in for here; how it is made is tested in modules/engine/tests.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { bindDeviceOwner, bindHost, bindPlace } from "../projections.ts";
import type { TermCtx } from "../projections.ts";
import { asked, codeOf, fakeHost, harness, reset } from "../fixtures/harness.ts";

const h = handlers as unknown as Record<string, (ctx: TermCtx, input: unknown) => Promise<Record<string, unknown>>>;
const AGENT = { kind: "agent" as const, id: "agt_dex" };
let n = 0;
const run = (ctx: TermCtx, over: Record<string, unknown> = {}): Promise<Record<string, unknown>> =>
  h["terminal.run"]!(ctx, { command: "echo hi", idempotencyKey: `k${++n}`, ...over });
const answer =
  (r: unknown): NonNullable<TermCtx["call"]> =>
  async (cap) => {
    if (cap !== "engine.turn.asked_by") throw new Error("not here");
    return r;
  };
const why = async (f: Promise<unknown>): Promise<[string, unknown] | "ran"> => {
  try {
    await f;
    return "ran";
  } catch (e) {
    return [codeOf(e) ?? "", (e as { error?: { details?: { reason?: unknown } } }).error?.details?.reason];
  }
};
const NOT_ASKED = ["permission.role_lacks_permission", "not_asked"];
const NOT_THEIRS = ["permission.role_lacks_permission", "not_your_computer"];

function setup() {
  reset();
  const hn = harness();
  const host = fakeHost({ "echo hi": { exitCode: 0, output: "hi" } });
  bindHost(host.host);
  bindDeviceOwner((p) => (p === "usr_dana" ? "yes" : "no"));
  bindPlace(async () => ({ team: false, agentComputer: false, runsOn: "device", deviceId: "dev_mac" }));
  const agent = (call: TermCtx["call"], person = "usr_dana"): TermCtx => ({
    ...hn.as(AGENT, person),
    thread: "thr_chat",
    ...(call ? { call } : {}),
  });
  return { hn, host, agent };
}

test("the person asked for it: the command runs on their computer, with no card", async () => {
  const { host, agent } = setup();
  assert.equal((await run(agent(asked("usr_dana"))))["output"], "hi");
  assert.equal(host.count("run"), 1);
});

test("an answer the person pressed runs there; one somebody else pressed does not", async () => {
  const { host, agent } = setup();
  assert.equal(await why(run(agent(answer({ kind: "message", routine: false, answeredBy: "usr_dana", beganBy: "usr_dana" })))), "ran");
  assert.deepEqual(await why(run(agent(answer({ kind: "message", routine: false, beganBy: "usr_ravi" })))), NOT_ASKED);
  // pressed in a chat that had read something from outside: theirs, and not their word
  assert.deepEqual(await why(run(agent(answer({ kind: "message", routine: false, answeredBy: "usr_dana" })))), NOT_ASKED);
  assert.equal(host.count("run"), 1);
});

test("a routine that is the person's own word runs there while they are away; one that is not does not", async () => {
  const { host, agent } = setup();
  assert.equal(await why(run(agent(answer({ kind: "wake", routine: true, routineBy: "usr_dana" })))), "ran");
  assert.deepEqual(await why(run(agent(answer({ kind: "wake", routine: true })))), NOT_ASKED);
  assert.deepEqual(await why(run(agent(answer({ kind: "wake", routine: true, routineBy: "usr_ravi" })))), NOT_ASKED);
  assert.equal(host.count("run"), 1);
});

test("nobody else's word opens it: a mail's wake, a helper's report, another person, a proof that can not be read", async () => {
  const { host, agent } = setup();
  for (const r of [
    { kind: "wake", routine: false },
    { kind: "handoff", routine: false },
    { kind: "message", routine: false },
    { kind: "message", routine: false, askedBy: { person: "usr_ravi", messageIds: ["m"], at: 1 } },
    { kind: "message", routine: false, askedBy: { person: "usr_dana", messageIds: [], at: 1 } },
    { kind: "none", routine: false },
    null,
  ])
    assert.deepEqual(await why(run(agent(answer(r)))), NOT_ASKED, JSON.stringify(r));
  assert.deepEqual(await why(run(agent(undefined))), NOT_ASKED);
  assert.equal(host.count("open") + host.count("run"), 0);
});

test("a tab opened on the person's word is not a way in later: every way to type in it asks again, reading and stopping its own work does not", async () => {
  const { hn, host, agent } = setup();
  const terminalId = String((await run(agent(asked("usr_dana"))))["terminalId"]);
  const later = (): TermCtx => agent(answer({ kind: "wake", routine: false }));
  assert.deepEqual(await why(run(later())), NOT_ASKED);
  assert.deepEqual(await why(run(later(), { terminalId })), NOT_ASKED);
  assert.deepEqual(await why(h["terminal.input"]!(later(), { terminalId, data: "ls\n" })), NOT_ASKED);
  assert.deepEqual(
    await why(h["terminal.open"]!(later(), { host: "device", deviceId: "dev_mac", idempotencyKey: `k${++n}` })),
    NOT_ASKED,
  );
  assert.equal(host.count("run"), 1);
  assert.equal(host.count("open"), 1);
  assert.equal(await why(h["terminal.read"]!(later(), { terminalId })), "ran");
  assert.equal(await why(h["terminal.interrupt"]!(later(), { terminalId })), "ran");
  // the person's own terminal is not the agent's to look into on somebody else's word
  const mine = (await h["terminal.open"]!(hn.ctx, {
    host: "device",
    deviceId: "dev_mac",
    idempotencyKey: `k${++n}`,
  })) as { terminal: { terminalId: string } };
  assert.deepEqual(await why(h["terminal.read"]!(later(), { terminalId: mine.terminal.terminalId })), NOT_ASKED);
});

test("the computer is its owner's: an agent of somebody else, that person themselves, and an agent where nobody can say whose it is, are all refused", async () => {
  const { hn, host, agent } = setup();
  const open = { host: "device", deviceId: "dev_mac" };
  assert.deepEqual(await why(run(agent(asked("usr_ravi"), "usr_ravi"))), NOT_THEIRS);
  assert.deepEqual(await why(h["terminal.open"]!(hn.as({ kind: "person", id: "usr_ravi" }), open)), NOT_THEIRS);
  bindDeviceOwner(null);
  assert.deepEqual(await why(run(agent(asked("usr_dana")))), ["permission.role_lacks_permission", "unknown_owner"]);
  assert.equal(host.count("open"), 0);
  assert.equal(await why(h["terminal.open"]!(hn.ctx, open)), "ran", "a person's own hand is as it was");
});

test("a person's own hand is not asked anything; an outside tool in their name and a step an agent wrote are not their hand", async () => {
  const { hn } = setup();
  const open = (over: Partial<TermCtx>): Promise<unknown> =>
    h["terminal.open"]!({ ...hn.ctx, ...over }, { host: "device", deviceId: "dev_mac", idempotencyKey: `k${++n}` });
  assert.equal(await why(open({ origin: "user" })), "ran");
  assert.deepEqual(await why(open({ origin: "mcp" })), NOT_ASKED);
  assert.deepEqual(await why(open({ byAgent: "agt_dex" })), NOT_ASKED);
});

test("a yes the person gave to this very call counts, somebody else's yes does not", async () => {
  const { agent } = setup();
  const yes = (by: string): TermCtx =>
    ({ ...agent(answer({ kind: "wake", routine: false })), callerCap: "gate.release", approvedBy: by }) as TermCtx;
  assert.equal(await why(run(yes("usr_dana"))), "ran");
  assert.deepEqual(await why(run(yes("usr_ravi"))), NOT_ASKED);
});

test("a Space that runs on somebody's computer: its server terminal is that computer, so an admin does not get in; on a real server nothing changes", async () => {
  const { hn } = setup();
  const server = { idempotencyKey: "srv-1" };
  const zoe = hn.as({ kind: "person", id: "usr_zoe" });
  assert.deepEqual(await why(h["terminal.open_server"]!(zoe, server)), NOT_THEIRS);
  bindDeviceOwner(() => "server");
  assert.equal(await why(h["terminal.open_server"]!(zoe, server)), "ran");
});

test("what runs in the person's name without their hand is not their word: an automation, a stored call, an outside tool", async () => {
  const { hn, host } = setup();
  const open = (ctx: TermCtx) =>
    h["terminal.open"]!(ctx, { host: "device", deviceId: "dev_mac", idempotencyKey: `k${++n}` });
  for (const origin of ["engine", "schedule", "hook", "mcp", undefined])
    assert.deepEqual(await why(open({ ...hn.ctx, origin })), NOT_ASKED, String(origin));
  assert.equal(host.count("open") + host.count("run"), 0);
  assert.equal(await why(open(hn.ctx)), "ran");
});
