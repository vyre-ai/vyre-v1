// The lock on a person's own computer: an agent works there on that person's own word, and on nothing else. The server's proof of who asked is stood in for here; how it is made is tested in modules/engine/tests.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { bindOthers } from "../../../lib/others-here.ts";
import { bindLook } from "../device-lock.ts";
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
    // Dex is Dana's own Assistant here; every other agent is refused on her computer (the last test)
    call: (async (cap: string, i: unknown) => {
      if (cap === "agents.get") return { agent: { kind: "assistant", ownerId: "usr_dana" } };
      if (!call) throw new Error("not here");
      return (call as (c: string, i: unknown) => Promise<unknown>)(cap, i);
    }) as NonNullable<TermCtx["call"]>,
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

test("their work, with words from outside before it: nothing runs without their yes to that very step", async () => {
  const { host, agent } = setup();
  const maybe = answer({ kind: "message", routine: false, answeredBy: "usr_dana", lookBy: "usr_dana" });
  bindLook(null);
  assert.deepEqual(await why(run(agent(maybe))), NOT_ASKED);
  const seen: unknown[] = [];
  let verdict: "go" | "stop" | "ask" = "go";
  bindLook(async (s) => (seen.push([s.cap, s.person, s.thread, (s.input as { command?: string }).command]), verdict));
  assert.equal(await why(run(agent(maybe))), "ran");
  assert.deepEqual(seen, [["terminal.run", "usr_dana", "thr_chat", "echo hi"]], "asked once for one call");
  verdict = "stop";
  assert.deepEqual(await why(run(agent(maybe))), ["permission.role_lacks_permission", "checked"]);
  verdict = "ask";
  assert.deepEqual(await why(run(agent(maybe))), NOT_ASKED);
  assert.equal(host.count("run"), 1);
  bindLook(null);
});

test("the person's own job: every way to put words in on their computer is looked at once, and what does not pass is told apart", async () => {
  const { host, agent } = setup();
  const mine = (): TermCtx => agent(asked("usr_dana"));
  const seen: unknown[] = [];
  let verdict: "go" | "stop" | "ask" = "go";
  bindLook(async (s) => (seen.push([s.cap, s.own]), verdict));
  const terminalId = String((await run(mine()))["terminalId"]);
  assert.deepEqual(seen, [["terminal.run", true]], "asked once for one call");
  const open = (over: object = {}): Promise<unknown> => h["terminal.open"]!(mine(), { host: "device", deviceId: "dev_mac", idempotencyKey: `k${++n}`, ...over });
  verdict = "stop";
  assert.deepEqual(await why(run(mine())), ["permission.role_lacks_permission", "checked"]);
  assert.deepEqual(await why(h["terminal.input"]!(mine(), { terminalId, data: "ls\n" })), ["permission.role_lacks_permission", "checked"]);
  assert.deepEqual(await why(h["terminal.keys"]!(mine(), { terminalId, keys: ["Enter"] })), ["permission.role_lacks_permission", "checked"]);
  verdict = "ask";
  assert.deepEqual(await why(run(mine())), ["permission.role_lacks_permission", "not_checked"]);
  bindLook(null);
  assert.deepEqual(await why(run(mine())), ["permission.role_lacks_permission", "not_checked"], "nobody to look: it stays shut");
  assert.equal(host.count("run"), 1);
  // an empty tab, reading and stopping carry no words in
  assert.equal(await why(open()), "ran");
  assert.equal(await why(h["terminal.read"]!(mine(), { terminalId })), "ran");
});

test("from a server: a command on the person's linked computer is judged by which computer it is", async () => {
  const { host, agent } = setup();
  bindDeviceOwner((p, deviceId) => (deviceId === undefined ? "server" : deviceId === "dev_mac" && p === "usr_dana" ? "yes" : "no"));
  let verdict: "go" | "stop" = "go";
  bindLook(async () => verdict);
  assert.equal(await why(run(agent(asked("usr_dana")))), "ran");
  verdict = "stop";
  assert.deepEqual(await why(run(agent(asked("usr_dana")))), ["permission.role_lacks_permission", "checked"]);
  assert.deepEqual(await why(run(agent(asked("usr_ravi"), "usr_ravi"))), NOT_THEIRS);
  assert.equal(host.count("run"), 1);
  bindLook(null);
});

test("a file taken from the person's computer or put on it is looked at like a command", async () => {
  const { agent } = setup();
  const seen: unknown[] = [];
  let verdict: "go" | "stop" = "stop";
  bindLook(async (s) => (seen.push([s.cap, (s.input as { path?: string }).path, s.own]), verdict));
  const get = (): Promise<unknown> => h["terminal.file.get"]!(agent(asked("usr_dana")), { path: "~/a.txt", idempotencyKey: `k${++n}` });
  const put = (): Promise<unknown> => h["terminal.file.put"]!(agent(asked("usr_dana")), { fileId: "fil_a", path: "~/b.txt", idempotencyKey: `k${++n}` });
  assert.deepEqual(await why(get()), ["permission.role_lacks_permission", "checked"]);
  assert.deepEqual(await why(put()), ["permission.role_lacks_permission", "checked"]);
  assert.deepEqual(seen, [["terminal.file.get", "~/a.txt", true], ["terminal.file.put", "~/b.txt", true]]);
  // let through, it is past the lock and goes on to the computer (this stand-in takes no files)
  verdict = "go";
  assert.equal(((await why(put())) as [string, unknown])[1], "computer_off");
  bindLook(null);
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
  assert.deepEqual(await why(open({ byAgent: "agt_dex" })), ["permission.role_lacks_permission", "shared_agent"]);
  const own = (async () => ({ agent: { kind: "assistant", ownerId: "usr_dana" } })) as NonNullable<TermCtx["call"]>;
  assert.deepEqual(await why(open({ byAgent: "agt_dex", call: own })), NOT_ASKED);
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

test("an agent somebody else can change does not work on their computer, even on their own word", async () => {
  const { host, agent } = setup();
  const SHARED = ["permission.role_lacks_permission", "shared_agent"];
  const as = (facts: unknown): TermCtx => {
    const ctx = agent(asked("usr_dana"));
    const call = ctx.call as (c: string, i: unknown) => Promise<unknown>;
    return { ...ctx, call: (async (cap: string, i: unknown) => {
      if (cap !== "agents.get") return call(cap, i);
      if (facts instanceof Error) throw facts;
      return { agent: facts };
    }) as NonNullable<TermCtx["call"]> };
  };
  assert.deepEqual(await why(run(as({ kind: "teammate", ownerId: "usr_dana" }))), SHARED, "one they made: an admin can still change it");
  assert.deepEqual(await why(run(as({ kind: "teammate", ownerId: "usr_pat" }))), SHARED);
  assert.deepEqual(await why(run(as({ kind: "assistant", ownerId: "usr_pat" }))), SHARED);
  assert.deepEqual(await why(run(as(new Error("no")))), SHARED, "what cannot be read is refused");
  assert.equal(host.count("run"), 0);
  assert.equal(await why(run(as({ kind: "assistant", ownerId: "usr_dana" }))), "ran");
});

test("with anyone else in the Space, every command waits for the person's own click: their words, a reader's go and somebody else's yes are not it", async () => {
  const { host, agent } = setup();
  const CLICK = ["permission.role_lacks_permission", "needs_click"];
  bindOthers(() => true);
  bindLook(async () => "go");
  const mine = (): TermCtx => agent(asked("usr_dana"));
  assert.deepEqual(await why(run(mine())), CLICK);
  assert.deepEqual(await why(run(agent(answer({ kind: "message", routine: false, lookBy: "usr_dana" })))), CLICK);
  assert.deepEqual(await why(run(agent(answer({ kind: "message", routine: true, routineBy: "usr_dana" })))), CLICK);
  assert.deepEqual(await why(h["terminal.file.put"]!(mine(), { fileId: "fil_a", path: "~/b.txt", idempotencyKey: `k${++n}` })), CLICK);
  // a stranger's start gets no card at all
  assert.deepEqual(await why(run(agent(answer({ kind: "message", routine: false, beganBy: "usr_ravi" })))), NOT_ASKED);
  const pressed = (by: string): TermCtx => ({ ...mine(), callerCap: "gate.release", approvedBy: by }) as TermCtx;
  assert.deepEqual(await why(run(pressed("usr_ravi"))), CLICK);
  assert.equal(host.count("run"), 0);
  assert.equal(await why(run(pressed("usr_dana"))), "ran");
  assert.equal(host.count("run"), 1);
  // nobody to say who is here counts as somebody
  bindOthers(null);
  assert.deepEqual(await why(run(mine())), CLICK);
  bindOthers(() => false);
  bindLook(null);
});
