// The numbers beside a chat: only measured ones, another person's account only as busy, and a past moment never shows today's number.
import test from "node:test";
import assert from "node:assert/strict";
import { figuresOf, noteSpeed } from "../handlers/figures.ts";
import { recordAccountLimits, usageGet } from "../handlers/usage.ts";
import { ensureExtra } from "../handlers/extra/schema.ts";
import { ensureInfo } from "../handlers/extra/reply-info.ts";
import { harness, NOW, codeOf } from "../fixtures/harness.ts";
import type { EngineCtx } from "../projections.ts";

const T = "thr_fig",
  A = "agt_fig",
  B = "agt_other";
const MINE = { ref: "#Dana_Claude", driver: "claude_code", kind: "subscription", title: "Claude Code", name: "Dana Claude Max", mine: true, status: "ok" };

function setup() {
  const h = harness({ threads: [{ threadId: T, agents: [{ agentId: A, mode: "lead", model: "claude-sonnet-5-5" }, { agentId: B, mode: "listen", model: "claude-sonnet-5-5" }] }] });
  const me = h.ctx.principal.id;
  const ctx: EngineCtx = {
    ...h.ctx,
    async call(cap, input) {
      if (cap === "engine.accounts.list") return { accounts: [MINE] };
      if (cap === "engine.account.resolve") return { accountRef: MINE.ref, payer: me, reason: "starter", allowed: true };
      if (cap === "agents.get") return { agent: {} };
      if (cap === "machines.list")
        return { machines: [{ machineId: "space", name: "Acme server", online: true, memBytes: 100, load: { cpuPct: 12, memUsedBytes: 40 } }, { machineId: "device:dev_x", name: "Somebody's laptop", online: true, memBytes: 100, load: { cpuPct: 1, memUsedBytes: 1 } }] };
      return h.ctx.call(cap, input);
    },
  };
  ensureExtra(h.db);
  ensureInfo(h.db);
  return { h, ctx, me };
}

let n = 0;
function turn(h: ReturnType<typeof harness>, o: { agent?: string; asker: string; from: number; to?: number; info?: unknown }): string {
  n += 1;
  const id = `trn_f${n}`;
  h.db.run(
    `INSERT INTO engine_turns (turn_id, thread_id, agent_id, asker, account_ref, engine, model, placement, state, trace_id, run_id, qseq, started_at, ended_at, tokens_in, tokens_out, cost_micros, error, retry_of)
     VALUES (?, ?, ?, ?, ?, 'claude_code', 'claude-sonnet-5-5', 'host', ?, ?, NULL, ?, ?, ?, 1000, 100, 0, NULL, NULL)`,
    id, T, o.agent ?? A, o.asker, MINE.ref, o.to === undefined ? "running" : "completed", "0".repeat(32), n, o.from, o.to ?? null,
  );
  if (o.info) h.db.run("INSERT INTO engine_turn_info (turn_id, thread_id, info, updated_at) VALUES (?, ?, ?, ?)", id, T, JSON.stringify(o.info), NOW);
  if (o.to === undefined) {
    h.db.run("INSERT OR REPLACE INTO engine_thread_lease (thread_id, holder, expires_at, turn_id) VALUES (?, 'host', ?, ?)", T, NOW + 60_000, id);
    h.db.run("INSERT INTO engine_thread_queue (thread_id, qseq, kind, agent_id, from_principal, priority, state, enqueued_at, routine, steer) VALUES (?, ?, 'message', ?, ?, 0, 'running', ?, 0, 0)", T, n, o.agent ?? A, o.asker, o.from);
  }
  return id;
}
const info = (o: object) => ({ tools: [], switches: [], ...o });

test("an agent that is writing has the speed of its last step; one that finished has none", async () => {
  const { h, ctx, me } = setup();
  turn(h, { agent: B, asker: me, from: NOW - 9000, to: NOW - 8000, info: info({ contextTokens: 5000, writes: [{ at: NOW - 8500, tokens: 500, ms: 1000 }] }) });
  const live = turn(h, { asker: me, from: NOW - 3000 });
  noteSpeed(h.db, live, { at: NOW - 100, tokens: 236, ms: 2000 });
  const out = await figuresOf(ctx, { threadId: T });
  assert.equal(out.agents.find((a) => a.agentId === A)?.speed, 118);
  assert.equal(out.agents.find((a) => a.agentId === B)?.speed, undefined);
  assert.deepEqual(out.computers, [{ machineId: "space", name: "Acme server", cpuPct: 12, memUsedBytes: 40, memBytes: 100 }], "only the computer the work is on");
});

test("my account shows its share used; a running answer on another person's account is only busy", async () => {
  const { h, ctx, me } = setup();
  recordAccountLimits(h.db, MINE.ref, { window: "session", pct: 43, resetsAt: NOW + 3_600_000 }, NOW);
  turn(h, { asker: me, from: NOW - 9000, to: NOW - 8000 });
  turn(h, { agent: B, asker: "usr_somebody_else", from: NOW - 1000 });
  const out = await figuresOf(ctx, { threadId: T });
  assert.deepEqual(out.accounts, [{ name: "Dana Claude Max", provider: "anthropic", agentIds: [A], session: { pct: 43, resetsAt: NOW + 3_600_000 } }]);
  assert.deepEqual(out.othersBusy, [B]);
  assert.equal((await usageGet(ctx, { threadId: T, agentId: A })).session?.pct, 43);
});

test("a past moment shows what was saved for it and nothing from now", async () => {
  const { h, ctx, me } = setup();
  recordAccountLimits(h.db, MINE.ref, { window: "session", pct: 90 }, NOW);
  turn(h, { asker: me, from: NOW - 20_000, to: NOW - 19_000, info: info({ contextTokens: 3000, contextWindow: 200_000 }) });
  turn(h, { asker: me, from: NOW - 10_000, to: NOW - 2000, info: info({ contextTokens: 9000, contextWindow: 200_000, writes: [{ at: NOW - 8000, tokens: 100, ms: 1000 }, { at: NOW - 4000, tokens: 300, ms: 1000 }] }) });
  const out = await figuresOf(ctx, { threadId: T, at: NOW - 6000 });
  assert.deepEqual(out, { agents: [{ agentId: A, speed: 100, context: { used: 3000, window: 200_000 }, model: "claude-sonnet-5-5" }], speeds: [100], accounts: [], othersBusy: [], computers: [] });
});

test("somebody who is not in the chat is told nothing, not even that it exists", async () => {
  const { ctx } = setup();
  const outside: EngineCtx = {
    ...ctx,
    async call(cap, input) {
      if (cap === "threads.get") throw Object.assign(new Error("no"), { code: "validation.not_found" });
      return ctx.call(cap, input);
    },
  };
  await assert.rejects(figuresOf(outside, { threadId: T }), (e) => codeOf(e) === "validation.not_found");
});

test("two people on one account: each is told only what their own work cost", async () => {
  const { h, ctx, me } = setup();
  const mine = turn(h, { asker: me, from: NOW - 9000, to: NOW - 8000 });
  const theirs = turn(h, { asker: "usr_somebody_else", from: NOW - 7000, to: NOW - 6000 });
  const again = turn(h, { asker: me, from: NOW - 5000, to: NOW - 4000 });
  for (const [id, cost] of [[mine, 300], [theirs, 700], [again, 20]] as const) h.db.run("UPDATE engine_turns SET cost_micros = ? WHERE turn_id = ?", cost, id);
  const out = await figuresOf(ctx, { threadId: T });
  assert.equal(out.accounts[0]?.costMicros, 320);
});

test("how long the first word took and how speed and context went come from the turn records", async () => {
  const { h, ctx, me } = setup();
  turn(h, { asker: me, from: NOW - 20_000, to: NOW - 19_000, info: info({ contextTokens: 3000, firstTokenAt: NOW - 19_400, writes: [{ at: NOW - 19_100, tokens: 100, ms: 1000 }] }) });
  turn(h, { asker: me, from: NOW - 10_000, to: NOW - 2000, info: info({ contextTokens: 9000, firstTokenAt: NOW - 8800, writes: [{ at: NOW - 4000, tokens: 300, ms: 1000 }] }) });
  const live = turn(h, { asker: me, from: NOW - 1500 });
  noteSpeed(h.db, live, { at: NOW - 100, tokens: 236, ms: 2000 });
  const out = await figuresOf(ctx, { threadId: T });
  const a = out.agents.find((x) => x.agentId === A);
  assert.equal(a?.firstWordMs, 1200, "the newest answer that had a first word");
  assert.equal(a?.model, "claude-sonnet-5-5");
  assert.deepEqual(a?.contextTrail, [3000, 9000]);
  assert.deepEqual(out.speeds, [100, 300, 118]);
  const before = await figuresOf(ctx, { threadId: T, at: NOW - 15_000 });
  assert.equal(before.agents[0]?.firstWordMs, 600);
  assert.equal(before.agents[0]?.contextTrail, undefined, "one point is no course");
  assert.deepEqual(before.speeds, [100]);
});

test("the processor of a computer over the last hour and its disk come with it, gaps left out", async () => {
  const { h, ctx, me } = setup();
  const base = ctx.call;
  const c: EngineCtx = {
    ...ctx,
    async call(cap, input) {
      if (cap === "machines.list") return { machines: [{ machineId: "space", name: "Acme server", online: true, memBytes: 100, diskBytes: 200, load: { cpuPct: 12, memUsedBytes: 40, diskFreeBytes: 50 } }] };
      if (cap === "machines.get") return { series: { "1h": [{ t: 1, cpuPct: 10 }, { t: 2 }, { t: 3, cpuPct: 30 }] } };
      return base.call(c, cap, input);
    },
  };
  turn(h, { asker: me, from: NOW - 1000 });
  const out = await figuresOf(c, { threadId: T });
  assert.equal(out.computers[0]?.diskPct, 75);
  assert.deepEqual(out.computers[0]?.cpuTrail, [10, 30]);
});

test("the context of each agent comes part by part, adding up to what the provider counted, with the fold where a summary took over", async () => {
  const { h, ctx, me } = setup();
  const parts = (seq: number, sizes: object) => ({ seq, sizes });
  turn(h, { asker: me, from: NOW - 9000, to: NOW - 8000, info: info({ contextTokens: 20_000, parts: parts(3, { vyre: { "Who the agent is": 3000 }, talk: { "": 4000 }, results: { "": 5000 } }) }) });
  turn(h, { asker: me, from: NOW - 7000, to: NOW - 6000, info: info({ contextTokens: 12_000, parts: parts(9, { vyre: { "Who the agent is": 3000 }, summary: { "": 1000 }, talk: { "": 500 } }) }) });
  const map = (await figuresOf(ctx, { threadId: T })).agents.find((a) => a.agentId === A)?.contextMap;
  assert.deepEqual(map?.messages, [3, 9]);
  assert.deepEqual(map?.parts.map((p) => [p.id, p.series]), [["own", [8000, 7500]], ["vyre", [3000, 3000]], ["summary", [0, 1000]], ["talk", [4000, 500]], ["results", [5000, 0]]]);
  assert.deepEqual(map?.parts.find((p) => p.id === "vyre")?.items, [{ name: "Who the agent is", tokens: 3000 }]);
  assert.deepEqual(map?.folds, [{ at: 1, folded: 8500, words: "At message 9 Vyre folded the older messages: 9k became a 1k summary. You can still read them above." }]);
  assert.equal(map?.total, 12_000 + 8500);
});

test("what tools answered in an earlier reply stays under files and results, until the session cannot hold it any more", async () => {
  const { h, ctx, me } = setup();
  const reply = (from: number, total: number, sizes: object) =>
    turn(h, { asker: me, from: NOW - from, to: NOW - from + 500, info: info({ contextTokens: total, parts: { seq: 10_000 - from, sizes } }) });
  reply(9000, 30_000, { results: { "": 5000 } });
  reply(7000, 31_000, { talk: { "": 500 } });
  reply(5000, 32_000, { results: { "": 1000 } });
  // the program started afresh: far less is in use than the earlier answers alone would take
  reply(3000, 20_000, { talk: { "": 600 } });
  const map = (await figuresOf(ctx, { threadId: T })).agents.find((a) => a.agentId === A)?.contextMap;
  assert.deepEqual(map?.parts.find((p) => p.id === "results")?.series, [5000, 5000, 6000, 0]);
});

test("parts that would add to more than the provider counted are shrunk to fit it", async () => {
  const { h, ctx, me } = setup();
  for (const from of [9000, 7000]) turn(h, { asker: me, from: NOW - from, to: NOW - from + 500, info: info({ contextTokens: 1000, parts: { seq: from, sizes: { talk: { "": 1500 }, vyre: { "How it works here": 500 } } } }) });
  const map = (await figuresOf(ctx, { threadId: T })).agents.find((a) => a.agentId === A)?.contextMap;
  assert.deepEqual(map?.parts.map((p) => [p.id, p.series[0]]), [["vyre", 250], ["talk", 750]]);
});

test("after only one reply the context already comes part by part", async () => {
  const { h, ctx, me } = setup();
  turn(h, { asker: me, from: NOW - 9000, to: NOW - 8000, info: info({ contextTokens: 30_000, parts: { seq: 1, sizes: { talk: { "": 120 }, vyre: { "Who the agent is": 3000 } } } }) });
  const map = (await figuresOf(ctx, { threadId: T })).agents.find((a) => a.agentId === A)?.contextMap;
  assert.deepEqual(map?.messages, [1]);
  assert.deepEqual(map?.parts.map((p) => [p.id, p.series]), [["own", [26880]], ["vyre", [3000]], ["talk", [120]]]);
});
