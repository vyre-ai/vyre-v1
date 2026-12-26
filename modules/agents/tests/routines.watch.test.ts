// agents: a watcher is a routine that runs when something happens, not at a time (P-CC_34): a new message in the channel it names starts one run under the routine owner.
// @reads /modules/agents/migrations/0001_agents.sql
// @reads /modules/agents/migrations/0002_routine_watch.sql
// Run on the final commit of this packet, after merging main, so the CI log lists this file as ok.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers, consumers } from "../impl.ts";
import { DANA, MAYA, assertEventsConform, contractErrors, failure, harness } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";

const h = handlers as unknown as Record<string, (ctx: Harness["ctx"], input: any) => Promise<any>>;
let n = 0;
const call = async (hn: Harness, cap: string, input: Record<string, unknown>): Promise<any> => {
  assert.deepEqual(contractErrors(cap, "in", input), [], `${cap}: input`);
  const out = await h[cap]!(hn.ctx, input);
  assert.deepEqual(contractErrors(cap, "out", out), [], `${cap}: output`);
  return out;
};
async function setup() {
  const hn = harness();
  const agent = (
    await call(hn, "agents.create", { name: "Scout", role: "Use me to watch intake.", idempotencyKey: `w${++n}` })
  ).agent;
  hn.clear();
  return { hn, id: agent.agentId as string };
}
const watch = (hn: Harness, id: string, over: Record<string, unknown> = {}) =>
  call(hn, "agents.routine.save", {
    agentId: id,
    title: "Greet new leads",
    kind: "watch",
    watch: { on: "message", channelId: "chn_leads" },
    prompt: "Say hello.",
    idempotencyKey: `x${++n}`,
    ...over,
  });
const msg = (over: Record<string, unknown> = {}) => ({
  name: "message.received",
  payload: {
    messageId: `msg_${++n}`,
    threadId: "thr_leads",
    threadSeq: 1,
    author: { kind: "person", id: "usr_pat" },
    kind: "text",
    depth: 0,
    mentions: [],
    hasBlocks: false,
    ...over,
  },
});
const fire = (hn: Harness, event: ReturnType<typeof msg>) =>
  (consumers["agents.watchers"].run as (c: Harness["ctx"], e: unknown) => Promise<string[]>)(hn.ctx, event);

test("a watcher is saved with no schedule, listed as a watcher, and never gets a next run", async () => {
  const { hn, id } = await setup();
  const { routine } = await watch(hn, id);
  assert.equal(routine.kind, "watch");
  assert.deepEqual(routine.watch, { on: "message", channelId: "chn_leads" });
  assert.equal(routine.cron, undefined);
  assert.equal(routine.nextRunAt, undefined, "nothing waits for a clock");
  assert.deepEqual((await call(hn, "agents.routines.list", { agentId: id })).routines, [routine]);
  assert.deepEqual(assertEventsConform(hn), []);
  // a schedule routine is unchanged, and turning a schedule into a watcher (and back) swaps what it waits for
  const sched = (
    await call(hn, "agents.routine.save", {
      agentId: id,
      title: "Digest",
      cron: "0 9 * * *",
      prompt: "p",
      idempotencyKey: "s1",
    })
  ).routine;
  assert.equal(sched.kind, undefined);
  assert.equal(sched.cron, "0 9 * * *");
  const flipped = (await watch(hn, id, { routineId: sched.routineId, title: "Digest" })).routine;
  assert.deepEqual([flipped.kind, flipped.cron, flipped.nextRunAt], ["watch", undefined, undefined]);
  const back = (
    await call(hn, "agents.routine.save", {
      agentId: id,
      routineId: sched.routineId,
      title: "Digest",
      cron: "0 9 * * *",
      prompt: "p",
      idempotencyKey: "s2",
    })
  ).routine;
  assert.deepEqual([back.kind, back.watch, back.cron], [undefined, undefined, "0 9 * * *"]);
});

test("a watcher needs its channel, and only a watcher may name one; a schedule needs its cron", async () => {
  const { hn, id } = await setup();
  // straight to the handler: these inputs are ones the contract itself may not describe (a missing watch, a bad channel id), and the handler must still refuse them
  const bad = (over: Record<string, unknown>) => {
    const input: Record<string, unknown> = {
      agentId: id,
      title: "Greet new leads",
      kind: "watch",
      watch: { on: "message", channelId: "chn_leads" },
      prompt: "Say hello.",
      idempotencyKey: `y${++n}`,
      ...over,
    };
    for (const k of Object.keys(input)) if (input[k] === undefined) delete input[k];
    return failure(() => h["agents.routine.save"]!(hn.ctx, input));
  };
  assert.equal(await bad({ watch: undefined }), "validation.bad_input");
  assert.equal(await bad({ watch: { on: "message", channelId: "usr_nope" } }), "validation.bad_input");
  assert.equal(
    await bad({ kind: "schedule", cron: "0 9 * * *" }),
    "validation.bad_input",
    "a schedule routine that names a watch is refused",
  );
  assert.equal(await bad({ kind: "schedule", watch: undefined, cron: undefined }), "validation.bad_input");
  assert.equal((await call(hn, "agents.routines.list", { agentId: id })).routines.length, 0, "nothing was saved");
});

test("a watcher on a channel its owner cannot read is refused with permission.no_grant and never saved", async () => {
  const { hn, id } = await setup();
  hn.allowOnly((_a, res) => !(res.type === "channel" && res.id === "chn_secret"));
  const code = await failure(() =>
    h["agents.routine.save"]!(hn.ctx, {
      agentId: id,
      title: "Spy",
      kind: "watch",
      watch: { on: "message", channelId: "chn_secret" },
      prompt: "Read.",
      idempotencyKey: "sec1",
    }),
  );
  assert.equal(code, "permission.no_grant");
  assert.equal((await call(hn, "agents.routines.list", { agentId: id })).routines.length, 0);
  // a channel they can read is fine, and changing an existing watcher to the secret channel is refused too
  const ok = (await watch(hn, id)).routine;
  const move = await failure(() =>
    h["agents.routine.save"]!(hn.ctx, {
      agentId: id,
      routineId: ok.routineId,
      title: "Greet new leads",
      kind: "watch",
      watch: { on: "message", channelId: "chn_secret" },
      prompt: "Say hello.",
      idempotencyKey: "sec2",
    }),
  );
  assert.equal(move, "permission.no_grant");
  assert.equal(
    (await call(hn, "agents.routines.list", { agentId: id })).routines[0].watch.channelId,
    "chn_leads",
    "the watcher still listens where it did",
  );
});

test("a new message in the watched channel starts one run under the routine owner; other channels, the agent itself and routine messages do not", async () => {
  const { hn, id } = await setup();
  const started: any[] = [];
  const keys: string[] = [];
  hn.world.answer("runs.start", (i: any, o: any) => {
    started.push(i);
    keys.push(String(o?.idempotencyKey));
    assert.equal(i.idempotencyKey, o?.idempotencyKey, "the key is in the input as well as the options");
    return { runId: `run_a${started.length}` };
  });
  hn.world.answer("threads.get", (i: any) => ({
    thread: { threadId: i.threadId, channelId: i.threadId === "thr_leads" ? "chn_leads" : "chn_other" },
  }));
  const { routine } = await watch(hn, id);
  hn.clear();
  const first = msg();
  assert.deepEqual(await fire(hn, first), ["run_a1"]);
  assert.deepEqual([started[0].kind, started[0].owner, started[0].name], ["routine", DANA, "Greet new leads"]);
  assert.deepEqual(
    [started[0].threadId, started[0].trigger],
    ["thr_leads", { messageId: first.payload.messageId, threadId: "thr_leads", channelId: "chn_leads" }],
    "the run carries the message, thread and channel that woke it",
  );
  assert.deepEqual(
    contractErrors("runs.start", "in", { ...started[0], idempotencyKey: keys[0] }),
    [],
    "what the watcher sends is a valid runs.start input",
  );
  assert.deepEqual(hn.named("agent.routine_run_started")[0]!.payload, {
    agentId: id,
    routineId: routine.routineId,
    runId: "run_a1",
    ownerId: DANA,
    requestedBy: `watch:${first.payload.messageId}`,
  });
  assert.deepEqual(assertEventsConform(hn), []);
  assert.deepEqual(await fire(hn, msg({ threadId: "thr_elsewhere" })), [], "another channel");
  assert.deepEqual(await fire(hn, msg({ author: { kind: "agent", id } })), [], "the watcher's own agent");
  assert.deepEqual(await fire(hn, msg({ via: "usr_dana" })), [], "a message posted on a routine");
  assert.equal(started.length, 1);
  // the same message twice asks for the same run (the idempotency key is the routine and the message), so the Run module starts one
  await fire(hn, first);
  assert.equal(keys[0], `watch:${routine.routineId}:${first.payload.messageId}`);
  assert.equal(keys[1], keys[0]);
  started.length = 1;
  // a disabled watcher is quiet
  await call(hn, "agents.routine.save", {
    agentId: id,
    routineId: routine.routineId,
    title: "Greet new leads",
    kind: "watch",
    watch: { on: "message", channelId: "chn_leads" },
    prompt: "Say hello.",
    enabled: false,
    idempotencyKey: "off1",
  });
  const before = started.length;
  assert.deepEqual(await fire(hn, msg()), []);
  assert.equal(started.length, before);
});
// run on the final commit

test("a schedule that posts into a channel its owner cannot use is refused with permission.no_grant and never saved (F47 audit)", async () => {
  const { hn, id } = await setup();
  hn.allowOnly((_a, res) => !(res.type === "channel" && res.id === "chn_secret"));
  const code = await failure(() =>
    h["agents.routine.save"]!(hn.ctx, {
      agentId: id,
      title: "Daily post",
      cron: "0 9 * * 1-5",
      channelId: "chn_secret",
      prompt: "Post the numbers.",
      idempotencyKey: "sec2",
    }),
  );
  assert.equal(code, "permission.no_grant");
  assert.equal((await call(hn, "agents.routines.list", { agentId: id })).routines.length, 0);
  const fine = await h["agents.routine.save"]!(hn.ctx, {
    agentId: id,
    title: "Daily post",
    cron: "0 9 * * 1-5",
    channelId: "chn_leads",
    prompt: "Post the numbers.",
    idempotencyKey: "sec3",
  });
  assert.equal(fine.routine.channelId, "chn_leads");
});

test("a routine whose channel did not change is saved without asking for the channel again; a new or changed channel is asked (r-auto2, 14 Nov 2026)", async () => {
  const { hn, id } = await setup();
  const saved = await h["agents.routine.save"]!(hn.ctx, {
    agentId: id,
    title: "Daily post",
    cron: "0 9 * * 1-5",
    channelId: "chn_leads",
    prompt: "Post the numbers.",
    idempotencyKey: "ch1",
  });
  // the person lost the channel since
  hn.allowOnly((_a, res) => !(res.type === "channel"));
  const paused = await h["agents.routine.save"]!(hn.ctx, {
    agentId: id,
    routineId: saved.routine.routineId,
    title: "Daily post",
    cron: "0 9 * * 1-5",
    channelId: "chn_leads",
    prompt: "Post the numbers.",
    enabled: false,
    idempotencyKey: "ch2",
  });
  assert.equal(paused.routine.enabled, false, "a person who lost the channel can still pause the routine");
  const code = await failure(() =>
    h["agents.routine.save"]!(hn.ctx, {
      agentId: id,
      routineId: saved.routine.routineId,
      title: "Daily post",
      cron: "0 9 * * 1-5",
      channelId: "chn_other",
      prompt: "Post the numbers.",
      idempotencyKey: "ch3",
    }),
  );
  assert.equal(code, "permission.no_grant", "a different channel they cannot use is still refused");
  const fresh = await failure(() =>
    h["agents.routine.save"]!(hn.ctx, {
      agentId: id,
      title: "Another",
      cron: "0 9 * * 1-5",
      channelId: "chn_leads",
      prompt: "Post.",
      idempotencyKey: "ch4",
    }),
  );
  assert.equal(fresh, "permission.no_grant", "a new routine naming the channel is asked");
});

type Refusal = { error: { code: string }; message: string };
// The general rights say yes to every member; only the chat knows who is in a closed channel (verifier, 22 Dec 2026).
const NOT_YOURS = "That chat does not exist or is not yours to open.";

test("a watcher on a channel its owner is not in is refused in the words the chat uses, and never saved", async () => {
  const { hn, id } = await setup();
  hn.chatAnswers((_p, r) => r.id !== "chn_closed");
  const closed = { on: "message", channelId: "chn_closed" };
  await assert.rejects(watch(hn, id, { watch: closed }), (e: Refusal) => e.error.code === "validation.not_found" && e.message === NOT_YOURS);
  assert.equal((await call(hn, "agents.routines.list", { agentId: id })).routines.length, 0);
});

test("every message asks the chat again, as the owner: somebody removed hears nothing and no run starts", async () => {
  const { hn, id } = await setup();
  let runs = 0;
  hn.world.answer("runs.start", () => ({ runId: `run_b${++runs}` }));
  hn.world.answer("threads.get", (i: { threadId: string }) => ({ thread: { threadId: i.threadId, channelId: "chn_leads" } }));
  const asked: string[] = [];
  let inside = true;
  hn.chatAnswers((p, r) => {
    asked.push(`${p} ${r.type} ${r.id}`);
    return inside;
  });
  const { routine } = await watch(hn, id);
  assert.deepEqual(await fire(hn, msg()), ["run_b1"]);
  inside = false;
  hn.clear();
  asked.length = 0;
  assert.deepEqual(await fire(hn, msg({ threadId: "thr_side" })), []);
  assert.deepEqual(asked, [`${DANA} thread thr_side`], "asked about the very chat the message is in, as the owner");
  assert.equal(runs, 1);
  assert.deepEqual(hn.named("agent.routine_run_started"), []);
  // the owner can still switch the watcher off, but cannot switch it on again
  const off = await watch(hn, id, { routineId: routine.routineId, enabled: false });
  assert.equal(off.routine.enabled, false);
  await assert.rejects(watch(hn, id, { routineId: routine.routineId }), (e: Refusal) => e.message === NOT_YOURS);
});

test("a watcher is not handed to a person who cannot see its channel", async () => {
  const { hn, id } = await setup();
  hn.chatAnswers((p) => p !== MAYA);
  const { routine } = await watch(hn, id);
  await assert.rejects(
    call(hn, "agents.routine.delegate", { agentId: id, routineId: routine.routineId, to: { kind: "person", id: MAYA } }),
    (e: Refusal) => e.error.code === "validation.precondition_failed" && /cannot read the channel it watches/.test(e.message),
  );
  assert.equal((await call(hn, "agents.routines.list", { agentId: id })).routines.length, 1, "it stays with its owner");
});

test("a schedule that posts into a chat its owner is not in is refused the same way", async () => {
  const { hn, id } = await setup();
  hn.chatAnswers((_p, r) => r.id !== "chn_closed");
  await assert.rejects(
    call(hn, "agents.routine.save", { agentId: id, title: "Daily", cron: "0 9 * * *", channelId: "chn_closed", prompt: "p", idempotencyKey: "cl1" }),
    (e: Refusal) => e.message === NOT_YOURS,
  );
  assert.equal((await call(hn, "agents.routines.list", { agentId: id })).routines.length, 0);
});

test("a watcher whose owner is suspended starts nothing, and stays on for when they are back", async () => {
  const { hn, id } = await setup();
  hn.world.answer("threads.get", () => ({ thread: { threadId: "thr_leads", channelId: "chn_leads" } }));
  hn.world.answer("runs.start", () => ({ runId: "run_back" }));
  await watch(hn, id);
  let status = "suspended";
  hn.world.answer("access.principals.get", () => ({ principal: { id: DANA, kind: "person", name: "Dana", status, roles: [] } }));
  assert.deepEqual(await fire(hn, msg()), []);
  status = "active";
  assert.equal((await fire(hn, msg())).length, 1);
});

test("a watcher does not start once the agents have gone back and forth as far as a chat allows: a person writes first", async () => {
  const { hn, id } = await setup();
  let runs = 0;
  hn.world.answer("runs.start", () => ({ runId: `run_h${++runs}` }));
  hn.world.answer("threads.get", () => ({ thread: { threadId: "thr_leads", channelId: "chn_leads" } }));
  await watch(hn, id);
  const other = { kind: "agent", id: "agt_other" };
  assert.deepEqual(await fire(hn, msg({ author: other, depth: 8 })), [], "at the limit nothing starts, so nothing is paid for");
  assert.equal((await fire(hn, msg({ author: other, depth: 7 }))).length, 1, "one short of it, it still answers");
  assert.equal((await fire(hn, msg({ depth: 0 }))).length, 1, "and a person writing starts it again");
});
