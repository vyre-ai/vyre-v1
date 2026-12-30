// The engine runtime on a daemon (P-L2_23): built on first use from the host half, a turn resolves its account through engine.account.resolve, a turn with no account raises one
// Unblock and wakes again when it is answered, usage goes to engine.turn.record_usage with the Vault item, and a thread a dead host left mid-turn is recovered at boot.
// @reads /modules/engine/migrations/0001_init.sql
// @reads /modules/engine/migrations/0003_unblock.sql
import test from "node:test";
import assert from "node:assert/strict";
import { handlers, consumers, hostSeams } from "../impl.ts";
import { closeNoAccountTasks, completerOf, ensureRuntime, resolveOne, wakeAfterUnblock } from "../runtime.ts";
import { withSpaceRule } from "../space-rule.ts";
import { boundEngine, bindEngine, sqlMessages, sqlQueue } from "../projections.ts";
import { ensureExtra } from "../handlers/extra/schema.ts";
import { createMcpOauth } from "../mcp-oauth.ts";
import { harness, openRaw } from "../fixtures/harness.ts";
import { scriptedProvider } from "../../../agent/src/turn-engine/scripted-session.ts";
import { until } from "../../../agent/src/turn-engine/harness.ts";
import type { DriverEvent } from "../../../agent/src/turn-engine/types.ts";
import type { EngineHostSeam } from "../runtime.ts";

const THREAD = "thr_est";
const THREADS = [
  { threadId: THREAD, kind: "chat", starter: "usr_dana", agents: [{ agentId: "agt_intake", mode: "lead" as const }] },
];
const say: DriverEvent[] = [
  { type: "text", text: "Hello." },
  { type: "usage", inputTokens: 10, outputTokens: 4 },
  { type: "done" },
];

interface Fake {
  calls: Array<{ cap: string; input: Record<string, unknown>; as: string | undefined }>;
  haveKey: boolean;
  accountsDown: boolean;
}
function hostFor(p: ReturnType<typeof scriptedProvider>, f: Fake): EngineHostSeam {
  return {
    holder: "host:spc_enginetest",
    openSession: p.openSession,
    now: () => 1_760_000_000_000,
    async call(cap, input, as) {
      if (cap === "engine.spend.agent_gate") return {}; // no money limit here
      const body = input as Record<string, unknown>;
      f.calls.push({ cap, input: body, as });
      if (cap === "engine.account.resolve") {
        if (f.accountsDown) throw new Error("down");
        return f.haveKey
          ? {
              accountRef: "#Dana_Anthropic",
              payer: "usr_dana",
              reason: "starter",
              allowed: true,
              itemId: "vit_aaaaaaaaaaaa",
            }
          : { accountRef: null, payer: null, reason: "none", allowed: false };
      }
      if (cap === "engine.accounts.list")
        return { accounts: [{ ref: "#Dana_Anthropic", driver: "claude_code", kind: "subscription", status: "ok" }] };
      if (cap === "tasks.create") return { task: { id: "tsk_unblock1" } };
      if (cap === "engine.turn.record_usage") return {};
      if (cap === "engine.spend.agent_gate") return {}; // no limit is used up
      if (cap === "agents.status") return { status: "awake" }; // the host answers whether the agent may take a turn (admission fails closed when it cannot)
      if (cap === "threads.get") return { thread: THREADS[0] }; // the person may open the chat, asked before work goes on by itself
      throw new Error(`unexpected ${cap}`);
    },
  };
}

test("a daemon without the host half leaves the engine unbound; with it, the first call builds and binds the runtime once", async () => {
  bindEngine(null);
  const h = harness({ threads: THREADS });
  assert.equal(await ensureRuntime(h.ctx), null);
  assert.throws(
    () => boundEngine(h.ctx),
    (e) => (e as { error?: { code?: string } }).error?.code === "internal.unavailable",
  );
  const f: Fake = { calls: [], haveKey: true, accountsDown: false };
  hostSeams.setEngineHost(hostFor(scriptedProvider({ script: say }), f));
  const a = await ensureRuntime(h.ctx);
  assert.ok(a);
  assert.equal(await ensureRuntime(h.ctx), a, "built once");
  assert.equal(boundEngine(h.ctx), a);
  hostSeams.setEngineHost(null);
  assert.throws(() => boundEngine(h.ctx));
});

test("two daemons in one process: only the daemon whose host half the module holds builds the runtime, on its own database", async () => {
  // the two-computer tests boot both computers' daemons in one process; the first one's periodic job built the runtime on its own database with the second's host half, and once the first
  // stopped every message on the second failed with "database is not open" and no turn ran (vault-matrix.personal-second, about one run in five)
  // each daemon's module ctx, with a seal (so the MCP sign-in store binds) and a db that says which daemon was asked
  const asked: string[] = [];
  const daemon = (name: string) => {
    const h = harness({ threads: THREADS });
    const db = {
      all: (sql: string, ...a: unknown[]) => {
        asked.push(name);
        return h.ctx.db.all(sql, ...a);
      },
      run: (sql: string, ...a: unknown[]) => {
        asked.push(name);
        return h.ctx.db.run(sql, ...a);
      },
    };
    const seal = {
      seal: (v: Uint8Array) => ({ keyId: "k", nonce: "", bytes: Buffer.from(v).toString("base64") }),
      unseal: (x: { bytes: string }) => new Uint8Array(Buffer.from(x.bytes, "base64")),
    };
    return { ...h.ctx, db, seal } as unknown as typeof h.ctx;
  };
  bindEngine(null);
  const first = daemon("first");
  const second = daemon("second");
  const f: Fake = { calls: [], haveKey: true, accountsDown: false };
  hostSeams.setEngineHost({ ...hostFor(scriptedProvider({ script: say }), f), ours: (db) => db === second.db });
  assert.equal(await ensureRuntime(first), null, "the first daemon's call builds nothing");
  assert.throws(() => boundEngine(second), "and binds nothing");
  const built = await ensureRuntime(second);
  assert.ok(built);
  assert.equal(boundEngine(second), built);
  assert.equal(await ensureRuntime(first), null, "nor is it handed the second daemon's runtime");
  // the MCP sign-in store stays on the second daemon's database after the first daemon's call
  asked.length = 0;
  try {
    createMcpOauth({ fetch: (() => Promise.reject(new Error("no network"))) as never }).forget("con_twodaemons");
  } catch {
    /* the harness has no sign-in table; which database was asked is what counts */
  }
  assert.deepEqual(asked, ["second"], "the sign-in store reads the second daemon's database");
  hostSeams.setEngineHost(null);
});

test("a turn runs on the account engine.account.resolve names, for the payer, and its usage is metered against the Vault item", async () => {
  const h = harness({ threads: THREADS });
  const p = scriptedProvider({ script: say });
  const f: Fake = { calls: [], haveKey: true, accountsDown: false };
  hostSeams.setEngineHost(hostFor(p, f));
  const engine = (await ensureRuntime(h.ctx))!;
  await handlers["engine.stop"]!(h.ctx as never, { threadId: THREAD } as never).catch(() => undefined); // opens the thread through threads.get
  engine.receive({ threadId: THREAD, author: { kind: "person", id: "usr_dana" }, body: "hello" });
  await engine.idle(THREAD);
  assert.deepEqual(
    f.calls
      .filter((c) => c.cap === "engine.account.resolve")
      .map((c) => [c.input.threadId, c.input.agentId, c.input.askerId, c.as]),
    [[THREAD, "agt_intake", "usr_dana", "usr_dana"]],
  );
  assert.equal(p.specs[0]?.account?.ref, "#Dana_Anthropic");
  assert.deepEqual(
    [p.specs[0]?.account?.driver, p.specs[0]?.account?.provider, p.specs[0]?.account?.itemId],
    ["claude_code", "anthropic", "vit_aaaaaaaaaaaa"],
  );
  const usage = f.calls.filter((c) => c.cap === "engine.turn.record_usage");
  assert.equal(usage.length, 1);
  assert.deepEqual(
    [usage[0]!.input.tokensIn, usage[0]!.input.tokensOut, usage[0]!.input.itemId, usage[0]!.as],
    [10, 4, "vit_aaaaaaaaaaaa", "usr_dana"],
  );
  hostSeams.setEngineHost(null);
});

test("the host hears how many turns run here as they start and end, so the desktop app waits for 0 before it updates", async () => {
  const h = harness({ threads: THREADS });
  const heard: number[] = [];
  const f: Fake = { calls: [], haveKey: true, accountsDown: false };
  hostSeams.setEngineHost({ ...hostFor(scriptedProvider({ script: say }), f), turns: (n) => heard.push(n) });
  const engine = (await ensureRuntime(h.ctx))!;
  await handlers["engine.stop"]!(h.ctx as never, { threadId: THREAD } as never).catch(() => undefined);
  engine.receive({ threadId: THREAD, author: { kind: "person", id: "usr_dana" }, body: "hello" });
  await engine.idle(THREAD);
  assert.deepEqual(heard, [1, 0]);
  hostSeams.setEngineHost(null);
});

test("no account in a chat: no session, no Unblock task (the chat says so inline), and the turn ends failed with no_account", async () => {
  const h = harness({ threads: THREADS });
  const p = scriptedProvider({ script: say });
  const f: Fake = { calls: [], haveKey: false, accountsDown: false };
  hostSeams.setEngineHost(hostFor(p, f));
  const engine = (await ensureRuntime(h.ctx))!;
  await handlers["engine.stop"]!(h.ctx as never, { threadId: THREAD } as never).catch(() => undefined);
  const codes: string[] = [];
  engine.subscribe((e) => {
    if (e.type === "turn.failed") codes.push(e.code);
  });
  engine.receive({ threadId: THREAD, author: { kind: "person", id: "usr_dana" }, body: "hello" });
  engine.receive({ threadId: THREAD, author: { kind: "person", id: "usr_dana" }, body: "hello again" });
  await engine.idle(THREAD);
  assert.equal(p.sessions.length, 0);
  assert.deepEqual(
    codes,
    ["no_account", "no_account"],
    "every message ends failed with no_account so the inline line shows",
  );
  assert.equal(f.calls.filter((c) => c.cap === "tasks.create").length, 0, "no task per failed message");
  assert.equal(h.rows("SELECT * FROM engine_unblock").length, 0);
  hostSeams.setEngineHost(null);
});

const WATCH_THREADS = [
  {
    threadId: THREAD,
    kind: "channel",
    starter: "usr_dana",
    agents: [{ agentId: "agt_intake", mode: "listen" as const, watches: true }],
  },
];

test("no account on an unattended (watching) turn: one Unblock per person, however many messages, and when it is done the agent wakes and answers", async () => {
  const h = harness({ threads: WATCH_THREADS });
  const p = scriptedProvider({ script: say });
  const f: Fake = { calls: [], haveKey: false, accountsDown: false };
  hostSeams.setEngineHost(hostFor(p, f));
  const engine = (await ensureRuntime(h.ctx))!;
  await handlers["engine.stop"]!(h.ctx as never, { threadId: THREAD } as never).catch(() => undefined);
  engine.receive({ threadId: THREAD, author: { kind: "person", id: "usr_dana" }, body: "one" });
  engine.receive({ threadId: THREAD, author: { kind: "person", id: "usr_dana" }, body: "two" });
  await engine.idle(THREAD);
  assert.equal(p.sessions.length, 0);
  const made = f.calls.filter((c) => c.cap === "tasks.create");
  assert.ok(made.length >= 1);
  assert.ok(
    made.every((c) => c.input.idempotencyKey === "no-account:usr_dana"),
    "de-duplicated by person: the same key every run",
  );
  assert.deepEqual(
    [made[0]!.input.kind, made[0]!.input.assigned, made[0]!.as],
    ["unblock", { kind: "person", id: "usr_dana" }, "usr_dana"],
  );
  assert.deepEqual(h.rows("SELECT task_id FROM engine_unblock"), [{ task_id: "tsk_unblock1" }]);
  f.haveKey = true;
  assert.deepEqual(await consumers["engine.unblock"].run(h.ctx as never, { payload: { taskId: "tsk_unblock1" } }), [
    "tsk_unblock1",
  ]);
  await engine.idle(THREAD);
  assert.equal(p.sessions.length, 1, "the agent ran");
  assert.equal(h.rows("SELECT * FROM engine_unblock").length, 0);
  assert.equal(
    await wakeAfterUnblock(h.ctx, "tsk_other"),
    false,
    "a task that was not an Unblock of ours wakes nothing",
  );
  hostSeams.setEngineHost(null);
});

test("an open no-account task (either title) closes by itself once its person has a working AI account; a person without one keeps theirs", async () => {
  const h = harness({ threads: THREADS });
  const p = scriptedProvider({ script: say });
  const f: Fake = { calls: [], haveKey: true, accountsDown: false };
  const open: Array<{ id: string; title: string; assigned: { kind: string; id: string } }> = [];
  const later = [
    { id: "tsk_a", title: "Connect an AI account", assigned: { kind: "person", id: "usr_dana" } },
    { id: "tsk_b", title: "Add a key so your agent can answer", assigned: { kind: "person", id: "usr_dana" } },
    { id: "tsk_c", title: "Connect an AI account", assigned: { kind: "person", id: "usr_noah" } },
    { id: "tsk_d", title: "Review the filing", assigned: { kind: "person", id: "usr_dana" } },
  ];
  const base = hostFor(p, f);
  hostSeams.setEngineHost({
    ...base,
    async call(cap, input, as) {
      if (cap === "engine.spend.agent_gate") return {}; // no money limit here
      if (cap === "tasks.list") {
        f.calls.push({ cap, input: input as Record<string, unknown>, as });
        return { tasks: open };
      }
      if (cap === "tasks.transition") {
        f.calls.push({ cap, input: input as Record<string, unknown>, as });
        return {};
      }
      if (cap === "engine.accounts.list" && as === "usr_noah") return { accounts: [] };
      if (cap === "engine.accounts.list")
        return { accounts: [{ ref: "#Dana_Anthropic", driver: "claude_code", kind: "subscription", status: "ok" }] };
      return base.call(cap, input, as);
    },
  });
  await ensureRuntime(h.ctx);
  await new Promise((r) => setTimeout(r, 20)); // the boot sweep ran against an empty list
  open.push(...later);
  h.ctx.db.run(
    "INSERT INTO engine_unblock (task_id, thread_id, agent_id, asker, at) VALUES ('tsk_a', ?, 'agt_intake', 'usr_dana', 1)",
    THREAD,
  );
  const closed = await consumers["engine.no_account_sweep"].run(h.ctx as never);
  assert.deepEqual(closed, ["tsk_a", "tsk_b"]);
  const moves = f.calls.filter((c) => c.cap === "tasks.transition");
  assert.deepEqual(
    moves.map((c) => [c.input.taskId, c.input.to, c.as]),
    [
      ["tsk_a", "canceled", "usr_dana"],
      ["tsk_b", "canceled", "usr_dana"],
    ],
  );
  assert.equal(h.rows("SELECT * FROM engine_unblock").length, 0, "the wake row goes with the task");
  hostSeams.setEngineHost(null);
});

test("a thread a dead host left with queued work is opened and run when the runtime is built", async () => {
  const raw = openRaw();
  const a = harness({ raw, threads: THREADS });
  // the dead host stored a message and queued the turn, then died
  const msg = sqlMessages(a.db, () => a.clock.t).append({
    id: "msg_dead1",
    threadId: THREAD,
    author: { kind: "person", id: "usr_dana" },
    mentions: [],
    depth: 0,
    body: "hello",
    at: a.clock.t,
  } as never);
  sqlQueue(a.db, Date.now).enqueue({
    threadId: THREAD,
    kind: "message",
    messageId: msg.id,
    agentId: "agt_intake",
    from: "usr_dana",
    priority: 1,
    enqueuedAt: a.clock.t,
    routine: false,
    steer: false,
  });
  const b = harness({ raw, threads: THREADS });
  bindEngine(null);
  const p = scriptedProvider({ script: say });
  const f: Fake = { calls: [], haveKey: true, accountsDown: false };
  hostSeams.setEngineHost(hostFor(p, f));
  const engine = (await ensureRuntime(b.ctx))!;
  await engine.idle(THREAD);
  assert.equal(p.sessions.length, 1, "the queued turn ran on the new host");
  assert.deepEqual(
    engine.turns(THREAD).map((t) => t.state),
    ["completed"],
  );
  hostSeams.setEngineHost(null);
});
test("with postAs the chat bridge is attached: the agent's reply is posted to the chat by the agent, once, under the id the engine gave it", async () => {
  const h = harness({ threads: THREADS });
  const p = scriptedProvider({ script: say });
  const f: Fake = { calls: [], haveKey: true, accountsDown: false };
  const posts: Array<{ agentId: string; threadId: string; body: string; clientId: string }> = [];
  hostSeams.setEngineHost({
    ...hostFor(p, f),
    postAs: async (agentId, post) => {
      posts.push({ agentId, threadId: post.threadId, body: post.body, clientId: post.clientId });
      return {};
    },
  });
  const engine = (await ensureRuntime(h.ctx))!;
  await handlers["engine.stop"]!(h.ctx as never, { threadId: THREAD } as never).catch(() => undefined);
  engine.receive({ threadId: THREAD, author: { kind: "person", id: "usr_dana" }, body: "hello" });
  await engine.idle(THREAD);
  await until(() => posts.length > 0);
  assert.equal(posts.length, 1);
  assert.deepEqual([posts[0]!.agentId, posts[0]!.threadId, posts[0]!.body], ["agt_intake", THREAD, "Hello."]);
  assert.equal(
    posts[0]!.clientId,
    engine.messages(THREAD).filter((m) => m.author.kind === "agent")[0]!.id,
    "the chat message id is the engine message id",
  );
  hostSeams.setEngineHost(null);
});

// Run on the final commit of this packet, after merging main, so the CI log lists this file as ok.

// ---- a Job's lifecycle: a server that stops, an agent that pauses or goes, a person who leaves (holes 10, 12) ----

const toolThenStop: DriverEvent[] = [
  { type: "block", kind: "tool_call", payload: { id: "c1", name: "send_email" } },
  { type: "text", text: "Sent." },
  { type: "done" },
];

/** The record the dead host left: a queue row running, its turn recorded, and for `touched` a tool already started. */
function deadTurn(h: ReturnType<typeof harness>, o: { touched: boolean }): { turnId: string } {
  ensureExtra(h.db);
  const msg = sqlMessages(h.db, () => h.clock.t).append({
    id: "msg_dead2",
    threadId: THREAD,
    author: { kind: "person", id: "usr_dana" },
    mentions: [],
    depth: 0,
    body: "send it",
    at: h.clock.t,
  } as never);
  const q = sqlQueue(h.db, Date.now);
  const item = q.enqueue({
    threadId: THREAD,
    kind: "message",
    messageId: msg.id,
    agentId: "agt_intake",
    from: "usr_dana",
    priority: 0,
    enqueuedAt: h.clock.t,
    routine: false,
    steer: false,
  });
  q.dequeue(THREAD);
  if (o.touched) q.touch(THREAD, item.qseq);
  const turnId = "trn_lost1";
  h.db.run(
    `INSERT INTO engine_turns (turn_id, thread_id, agent_id, asker, account_ref, engine, model, placement, state, trace_id, run_id, qseq, started_at, ended_at, tokens_in, tokens_out, cost_micros, error, retry_of)
     VALUES (?, ?, 'agt_intake', 'usr_dana', NULL, 'chat', '', 'host', 'running', 'tr', NULL, ?, ?, NULL, 0, 0, 0, NULL, NULL)`,
    turnId,
    THREAD,
    item.qseq,
    h.clock.t,
  );
  return { turnId };
}
function recording(
  f: Fake,
  p: ReturnType<typeof scriptedProvider>,
  h: ReturnType<typeof harness>,
  extra: Partial<EngineHostSeam> = {},
): EngineHostSeam {
  const base = hostFor(p, f);
  return {
    ...base,
    async call(cap, input, as) {
      if (cap === "engine.spend.agent_gate") return {}; // no money limit here
      if (cap === "engine.turn.record") {
        f.calls.push({ cap, input: input as Record<string, unknown>, as });
        return handlers[cap]!(h.server as never, input as never);
      }
      if (cap === "threads.get") {
        f.calls.push({ cap, input: input as Record<string, unknown>, as });
        return { thread: THREADS[0] };
      }
      if (cap === "agents.status") return { status: "awake" };
      return base.call(cap, input, as);
    },
    ...extra,
  };
}

test("a server that dies in the middle of a turn that used a tool never runs it again: the record closes, the chat says so, and Try again is real", async () => {
  bindEngine(null);
  const h = harness({ threads: THREADS });
  const { turnId } = deadTurn(h, { touched: true });
  const p = scriptedProvider({ script: say });
  const f: Fake = { calls: [], haveKey: true, accountsDown: false };
  const posts: Array<{
    blocks: Array<{ type: string; data: { code?: string; turnId?: string } }>;
    actingFor?: string;
  }> = [];
  hostSeams.setEngineHost(
    recording(f, p, h, {
      postAs: async (_a, post) => {
        posts.push(post as never);
        return {};
      },
    }),
  );
  const engine = (await ensureRuntime(h.ctx))!;
  await engine.idle(THREAD);
  await until(() => posts.length > 0);
  assert.equal(p.sessions.length, 0, "nothing ran again by itself");
  const block = posts[0]!.blocks.find((b) => b.type === "turn_status")!;
  assert.deepEqual(
    [block.data.code, block.data.turnId, posts[0]!.actingFor],
    ["host_lost", turnId, "usr_dana"],
    "the card names the real turn, posted for the person it ran for",
  );
  await until(() =>
    h.db
      .all("SELECT state FROM engine_turns WHERE turn_id = ?", turnId)
      .some((r) => (r as { state: string }).state === "failed"),
  );
  assert.ok(
    f.calls.some((c) => c.cap === "threads.get" && c.as === "usr_dana"),
    "a private chat is read as its person: the host itself is not in it",
  );
  assert.equal(h.named("turn.failed").length, 1, "the log hears it failed, so the agent stops reading as Working");

  // Try again is the person's decision, and it reaches the engine
  await handlers["engine.turn.retry"]!(h.ctx as never, { turnId } as never);
  await engine.idle(THREAD);
  await until(() => p.sessions.length === 1);
  await engine.idle(THREAD);
  assert.equal(engine.turns(THREAD).at(-1)?.state, "completed");
  await until(() =>
    h.db
      .all("SELECT state FROM engine_turns WHERE retry_of = ?", turnId)
      .some((r) => (r as { state: string }).state === "completed"),
  );
  hostSeams.setEngineHost(null);
});

test("a turn that had done nothing yet runs again by itself, with no card: a restart should not be a chore", async () => {
  bindEngine(null);
  const h = harness({ threads: THREADS });
  deadTurn(h, { touched: false });
  const p = scriptedProvider({ script: say });
  const f: Fake = { calls: [], haveKey: true, accountsDown: false };
  hostSeams.setEngineHost(recording(f, p, h));
  const engine = (await ensureRuntime(h.ctx))!;
  await engine.idle(THREAD);
  assert.equal(p.sessions.length, 1);
  assert.equal(h.named("turn.failed").length, 0);
  hostSeams.setEngineHost(null);
});

test("Try again runs now, not whenever the next message arrives, and a second press is the same retry", async () => {
  bindEngine(null);
  const h = harness({ threads: THREADS });
  const p = scriptedProvider({ script: [{ type: "error", code: "provider.down", message: "boom", retryable: true }] });
  const f: Fake = { calls: [], haveKey: true, accountsDown: false };
  hostSeams.setEngineHost(recording(f, p, h));
  const engine = (await ensureRuntime(h.ctx))!;
  await handlers["engine.stop"]!(h.ctx as never, { threadId: THREAD } as never).catch(() => undefined);
  engine.receive({ threadId: THREAD, author: { kind: "person", id: "usr_dana" }, body: "hello" });
  await engine.idle(THREAD);
  const failed = engine.turns(THREAD)[0]!;
  await until(() =>
    h.db
      .all("SELECT state FROM engine_turns WHERE turn_id = ?", failed.id)
      .some((r) => (r as { state: string }).state === "failed"),
  );
  await handlers["engine.turn.retry"]!(h.ctx as never, { turnId: failed.id } as never);
  await until(() => p.sessions.length === 2);
  hostSeams.setEngineHost(null);
});

test("after three failures in a row a person's Try again still runs, also for work that started by itself", async () => {
  bindEngine(null);
  const h = harness({ threads: THREADS });
  const p = scriptedProvider({ script: [{ type: "error", code: "provider.down", message: "boom" }] });
  const f: Fake = { calls: [], haveKey: true, accountsDown: false };
  hostSeams.setEngineHost(recording(f, p, h));
  const engine = (await ensureRuntime(h.ctx))!;
  engine.openThread({ id: THREAD, kind: "chat", starter: "usr_dana", agents: [{ id: "agt_intake", mode: "lead" }] });
  for (let i = 1; i <= 3; i++) {
    engine.wake(THREAD, "agt_intake", { about: "test", from: "usr_dana" });
    await engine.idle(THREAD);
  }
  const tried = p.sessions.length;
  engine.wake(THREAD, "agt_intake", { about: "test", from: "usr_dana" });
  await engine.idle(THREAD);
  assert.equal(p.sessions.length, tried, "held: a wake does not repeat the failure");
  const last = engine.turns(THREAD).at(-1)!;
  await until(() =>
    h.db
      .all("SELECT state FROM engine_turns WHERE turn_id = ?", last.id)
      .some((r) => (r as { state: string }).state === "failed"),
  );
  await handlers["engine.turn.retry"]!(h.ctx as never, { turnId: last.id } as never);
  await engine.idle(THREAD);
  assert.equal(p.sessions.length, tried + 1, "the press is tried at once");
  hostSeams.setEngineHost(null);
});

test("a parked turn still goes on after a restart: the Gate's answer opens the thread again, read as the person it was for", async () => {
  bindEngine(null);
  const h = harness({ threads: THREADS });
  sqlQueue(h.db, Date.now);
  h.db.run(
    "INSERT INTO engine_waits (task_id, thread_id, turn_id, agent_id, call_id, tool_name, asker, run_id, at, resolution, wake_qseq) VALUES ('tsk_held', ?, 'trn_old', 'agt_intake', 'c1', 'send_email', 'usr_dana', NULL, 1, NULL, NULL)",
    THREAD,
  );
  const p = scriptedProvider({ script: say });
  const f: Fake = { calls: [], haveKey: true, accountsDown: false };
  hostSeams.setEngineHost(recording(f, p, h));
  const engine = (await ensureRuntime(h.ctx))!;
  const out = (await consumers["engine.gate_resume"].run(
    h.ctx as never,
    { name: "gate.denied", payload: { holdId: "hld_1", taskId: "tsk_held" } } as never,
  )) as { queued?: number | null };
  assert.equal(typeof out.queued, "number", "the wake is queued, not lost");
  await until(() => p.sessions.length === 1);
  await engine.idle(THREAD);
  hostSeams.setEngineHost(null);
});

test("a paused agent stops mid-turn and takes no new one; deleting it ends what is parked and its Jobs; a Job that paused picks up again", async () => {
  bindEngine(null);
  const h = harness({ threads: THREADS });
  let release = (): void => undefined;
  const hold = new Promise<void>((r) => {
    release = r;
  });
  const p = scriptedProvider({
    script: toolThenStop,
    beforeEvent: async (i) => {
      if (i === 1) await hold;
    },
  });
  const f: Fake = { calls: [], haveKey: true, accountsDown: false };
  let status = "awake";
  const host = recording(f, p, h);
  const inner = host.call;
  hostSeams.setEngineHost({
    ...host,
    async call(cap, input, as) {
      if (cap === "engine.spend.agent_gate") return {}; // no money limit here
      return cap === "agents.status" ? { status, reason: "Audit" } : inner(cap, input, as);
    },
  });
  const engine = (await ensureRuntime(h.ctx))!;
  await handlers["engine.stop"]!(h.ctx as never, { threadId: THREAD } as never).catch(() => undefined);
  h.db.run(
    "INSERT INTO engine_crew_job (job_id, thread_id, lead_thread_id, project_id, agent_id, asker, title, branch, base_branch, repo_path, state, started_at) VALUES ('crw_1', ?, 'thr_lead', 'prj_1', 'agt_intake', 'usr_dana', 'T', 'crew/x', 'main', '/r', 'working', 1)",
    THREAD,
  );
  engine.receive({ threadId: THREAD, author: { kind: "person", id: "usr_dana" }, body: "go" });
  await until(() => p.sessions.length === 1 && sqlQueue(h.db, Date.now).running(THREAD).length === 1);
  status = "paused";
  await consumers["engine.agent_lifecycle"].run(
    h.ctx as never,
    { name: "agent.paused", payload: { agentId: "agt_intake" } } as never,
  );
  release();
  await engine.idle(THREAD);
  assert.equal(engine.turns(THREAD)[0]?.state, "cancelled");
  assert.equal(
    (h.db.all("SELECT state FROM engine_crew_job WHERE job_id = 'crw_1'")[0] as { state: string }).state,
    "paused",
  );
  engine.receive({ threadId: THREAD, author: { kind: "person", id: "usr_dana" }, body: "still there?" });
  await engine.idle(THREAD);
  assert.equal(p.sessions.length, 1, "a paused agent opens no session");
  assert.equal(engine.turns(THREAD).at(-1)?.error?.code, "agent_paused");

  status = "awake";
  await consumers["engine.agent_lifecycle"].run(
    h.ctx as never,
    { name: "agent.resumed", payload: { agentId: "agt_intake" } } as never,
  );
  await until(() => p.sessions.length === 2);
  await engine.idle(THREAD);
  assert.equal(
    (h.db.all("SELECT state FROM engine_crew_job WHERE job_id = 'crw_1'")[0] as { state: string }).state,
    "working",
  );

  await consumers["engine.agent_lifecycle"].run(
    h.ctx as never,
    { name: "agent.deleted", payload: { agentId: "agt_intake" } } as never,
  );
  assert.equal(
    (h.db.all("SELECT state FROM engine_crew_job WHERE job_id = 'crw_1'")[0] as { state: string }).state,
    "stopped",
  );
  hostSeams.setEngineHost(null);
});

test("an agent taken out of a thread while it is working there stops, and one that stepped out itself goes on", async () => {
  bindEngine(null);
  const h = harness({ threads: THREADS });
  let release = (): void => undefined;
  const hold = new Promise<void>((r) => {
    release = r;
  });
  const p = scriptedProvider({
    script: toolThenStop,
    beforeEvent: async (i) => {
      if (i === 1) await hold;
    },
  });
  const f: Fake = { calls: [], haveKey: true, accountsDown: false };
  let status = "awake";
  const host = recording(f, p, h);
  const inner = host.call;
  hostSeams.setEngineHost({
    ...host,
    async call(cap, input, as) {
      if (cap === "engine.spend.agent_gate") return {}; // no money limit here
      return cap === "agents.status" ? { status, reason: "Audit" } : inner(cap, input, as);
    },
  });
  const engine = (await ensureRuntime(h.ctx))!;
  await Promise.allSettled([handlers["engine.stop"]!(h.ctx as never, { threadId: THREAD } as never)]); // opens the thread in the engine
  engine.receive({ threadId: THREAD, author: { kind: "person", id: "usr_dana" }, body: "go" });
  await until(() => p.sessions.length === 1 && sqlQueue(h.db, Date.now).running(THREAD).length === 1);
  const out = (by: string) => consumers["engine.agent_taken_out"].run(h.ctx as never, { payload: { threadId: THREAD, agentId: "agt_intake", by } } as never);
  await out("agt_intake");
  assert.equal(sqlQueue(h.db, Date.now).running(THREAD).length, 1, "it left by its own step: its turn goes on");
  await out("usr_dana");
  release();
  await engine.idle(THREAD);
  assert.equal(engine.turns(THREAD)[0]?.state, "cancelled");
  hostSeams.setEngineHost(null);
});

test("a person leaving stops what ran for them, drops their parked turns and their Jobs, and a chat they owned runs for the new owner", async () => {
  bindEngine(null);
  const h = harness({ threads: THREADS });
  const p = scriptedProvider({ script: say });
  const f: Fake = { calls: [], haveKey: true, accountsDown: false };
  hostSeams.setEngineHost(recording(f, p, h));
  const engine = (await ensureRuntime(h.ctx))!;
  await handlers["engine.stop"]!(h.ctx as never, { threadId: THREAD } as never).catch(() => undefined);
  h.db.run(
    "INSERT INTO engine_waits (task_id, thread_id, turn_id, agent_id, call_id, tool_name, asker, run_id, at, resolution, wake_qseq) VALUES ('tsk_held', 'thr_other', 'trn_old', 'agt_intake', 'c1', 'send_email', 'usr_dana', NULL, 1, NULL, NULL)",
  );
  h.db.run(
    "INSERT INTO engine_crew_job (job_id, thread_id, lead_thread_id, project_id, agent_id, asker, title, branch, base_branch, repo_path, state, started_at) VALUES ('crw_2', 'thr_job', 'thr_lead', 'prj_1', 'agt_intake', 'usr_dana', 'T', 'crew/x', 'main', '/r', 'working', 1)",
  );
  await consumers["engine.person_left"].run(h.ctx as never, { payload: { personId: "usr_dana" } } as never);
  assert.equal(h.db.all("SELECT 1 FROM engine_waits WHERE task_id = 'tsk_held'").length, 0);
  assert.equal(
    (h.db.all("SELECT state FROM engine_crew_job WHERE job_id = 'crw_2'")[0] as { state: string }).state,
    "stopped",
  );
  await consumers["engine.thread_owner"].run(
    h.ctx as never,
    { payload: { threadId: THREAD, starter: "usr_maya" } } as never,
  );
  await until(() => {
    engine.wake(THREAD, "agt_intake", { about: "test", from: "usr_maya" });
    return true;
  });
  await until(() => p.specs.length > 0);
  assert.equal(
    p.specs[0]?.asker,
    "usr_maya",
    "the turn runs for the new owner, the person the resolver was asked about; the host fake answers usr_dana as the payer, and who pays is not whose folder it works in (F75)",
  );
  assert.deepEqual(
    f.calls.filter((c) => c.cap === "engine.account.resolve").map((c) => c.input.askerId),
    ["usr_maya"],
  );
  await engine.idle(THREAD);
  hostSeams.setEngineHost(null);
});

test("a Job with nothing running for it for a minute reads as lost, not as working for ever; a parked one is waiting, not lost", async () => {
  const { markLostJobs, LOST_AFTER_MS } = await import("../handlers/departures.ts");
  const h = harness({ threads: THREADS });
  const job = (id: string, thread: string, at: number): void => {
    h.db.run(
      "INSERT INTO engine_crew_job (job_id, thread_id, lead_thread_id, project_id, agent_id, asker, title, branch, base_branch, repo_path, state, started_at) VALUES (?, ?, 'thr_lead', 'prj_1', 'agt_intake', 'usr_dana', 'T', 'crew/x', 'main', '/r', 'working', ?)",
      id,
      thread,
      at,
    );
  };
  sqlQueue(h.db, Date.now);
  job("crw_old", "thr_old", h.clock.t - LOST_AFTER_MS - 1);
  job("crw_new", "thr_new", h.clock.t);
  job("crw_parked", "thr_parked", h.clock.t - LOST_AFTER_MS - 1);
  h.db.run(
    "INSERT INTO engine_waits (task_id, thread_id, turn_id, agent_id, call_id, tool_name, asker, run_id, at, resolution, wake_qseq) VALUES ('tsk_p', 'thr_parked', 'trn_o', 'agt_intake', 'c1', 'x', 'usr_dana', NULL, 1, NULL, NULL)",
  );
  assert.deepEqual(markLostJobs(h.ctx), ["crw_old"]);
});

test("a paid key is offered once, and marking the Need done lets it answer in that chat", async () => {
  bindEngine(null);
  const h = harness({ threads: THREADS });
  const p = scriptedProvider({ script: say });
  const f: Fake = { calls: [], haveKey: true, accountsDown: false };
  const base = recording(f, p, h);
  let allowed = false;
  const created: Array<Record<string, unknown>> = [];
  hostSeams.setEngineHost({
    ...base,
    async call(cap, input, as) {
      if (cap === "engine.spend.agent_gate") return {}; // no money limit here
      if (cap === "engine.account.resolve")
        return {
          accountRef: "#Dana_Key",
          payer: "usr_dana",
          reason: "starter",
          allowed: true,
          itemId: "vit_bbbbbbbbbbbb",
          fellBack: true,
        };
      if (cap === "engine.accounts.list")
        return {
          accounts: [{ ref: "#Dana_Key", driver: "anthropic", kind: "api_key", name: "Dana's key", status: "ok" }],
        };
      if (cap === "tasks.create") {
        created.push(input as Record<string, unknown>);
        return { task: { id: "tsk_paid" } };
      }
      if (cap === "engine.turn.record") {
        allowed = allowed || false;
        return {};
      }
      return base.call(cap, input, as);
    },
  });
  const engine = (await ensureRuntime(h.ctx))!;
  await handlers["engine.stop"]!(h.ctx as never, { threadId: THREAD } as never).catch(() => undefined);
  engine.receive({ threadId: THREAD, author: { kind: "person", id: "usr_dana" }, body: "hello" });
  await engine.idle(THREAD);
  assert.equal(p.sessions.length, 0, "no paid session before the yes");
  assert.equal(engine.turns(THREAD)[0]?.error?.code, "paid_fallback");
  assert.equal(created.length, 1);
  assert.equal(created[0]!["title"], "Use Dana's key?");
  await consumers["engine.unblock"].run(h.ctx as never, { payload: { taskId: "tsk_paid", movedBy: { id: "usr_dana", kind: "person" } } } as never);
  await until(() => p.sessions.length === 1);
  await engine.idle(THREAD);
  assert.equal(engine.turns(THREAD).at(-1)?.state, "completed");
  assert.equal(p.sessions.length, 1, "what waited is answered once, not once more for the wake");
  hostSeams.setEngineHost(null);
});

test("a turn's account says when it is a key of the Space and not the person's own", async () => {
  const q = { threadId: "thr_1", agentId: "agt_1", askerId: "usr_1" };
  const on = (mine: boolean) =>
    ({
      call: async (cap: string) =>
        cap === "engine.account.resolve"
          ? { accountRef: "#Key", payer: "usr_1", reason: "starter", allowed: true }
          : { accounts: [{ ref: "#Key", driver: "api", kind: "key", mine }] },
    }) as never;
  assert.equal((await resolveOne(on(false), q))?.shared, true);
  assert.equal((await resolveOne(on(true), q))?.shared, undefined);
});

test("a turn with no account says so in the log once; the look for another account while the first is set aside does not", async () => {
  const none = { accountRef: null, payer: null, reason: "none", allowed: false, why: "no_account" };
  const logged: string[] = [];
  const h = { call: async () => none, log: (m: string) => logged.push(m) } as never;
  const q = { threadId: "thr_1", agentId: "agt_1", askerId: "usr_1" };
  assert.equal(await resolveOne(h, q), null);
  assert.deepEqual(logged, ["no account can pay for this turn"], "a turn that really has none says so");
  assert.equal(await resolveOne(h, { ...q, unavailable: ["#Key"], probe: true }), null);
  assert.equal(logged.length, 1, "a probe that finds nothing is expected and says nothing");
});

test("two daemons in one process: a second host half wired over the first does not close the first's opener (its daemon may still be running); the first is handed a retire that does", async () => {
  bindEngine(null);
  const h = harness({ threads: THREADS });
  const f: Fake = { calls: [], haveKey: true, accountsDown: false };
  const closing: Array<Promise<void>> = [];
  // no scripted opener: the module builds the real one from the session ports, which is the one that holds processes and must be closed
  const first: EngineHostSeam = {
    ...hostFor(scriptedProvider({ script: say }), f),
    session: { source: {} as never, reportMiss: () => undefined, mcp: {} as never },
    closing: (d) => {
      closing.push(d);
    },
  };
  delete (first as { openSession?: unknown }).openSession;
  hostSeams.setEngineHost(first);
  assert.ok(await ensureRuntime(h.ctx), "the first daemon's runtime and opener are built");
  hostSeams.setEngineHost(hostFor(scriptedProvider({ script: say }), f)); // the second daemon wires the seam
  assert.equal(closing.length, 0, "the first daemon is still running: nothing is closed under it");
  assert.equal(typeof first.retire, "function", "the first host half can close its own opener when its daemon stops");
  await first.retire!();
  assert.equal(closing.length, 1, "retire closed the opener and told the host half");
  hostSeams.setEngineHost(null);
});

test("two daemons in one process: the first keeps looking for its people's keys while it runs, also after the second has built its own runtime, and stops looking when it stops", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  bindEngine(null);
  const f: Fake = { calls: [], haveKey: true, accountsDown: false };
  const looks = { first: 0, second: 0 };
  const daemon = (who: "first" | "second") => {
    const h = harness({ threads: THREADS });
    const all = h.ctx.db.all.bind(h.ctx.db);
    h.ctx.db.all = ((sql: string, ...args: never[]) => {
      if (sql.includes("AS person FROM engine_thread_queue")) looks[who]++;
      return all(sql, ...args);
    }) as typeof h.ctx.db.all;
    const half: EngineHostSeam = { ...hostFor(scriptedProvider({ script: say }), f), keyHeld: () => false };
    return { ctx: h.ctx, half };
  };
  const first = daemon("first"),
    second = daemon("second");
  hostSeams.setEngineHost(first.half);
  assert.ok(await ensureRuntime(first.ctx));
  hostSeams.setEngineHost(second.half);
  assert.ok(await ensureRuntime(second.ctx));
  looks.first = looks.second = 0; // building a runtime looks once by itself
  t.mock.timers.tick(5_000);
  assert.deepEqual(looks, { first: 1, second: 1 }, "both run, both look");
  await first.half.retire?.();
  t.mock.timers.tick(5_000);
  assert.deepEqual(looks, { first: 1, second: 2 }, "the first has stopped: its database is closed now, so it must not be read");
  hostSeams.setEngineHost(null);
  t.mock.timers.tick(5_000);
  assert.deepEqual(looks, { first: 1, second: 2 });
});

test("two daemons in one process: the second stops first and the first gets its seam back; when the first then stops, what it built before the second came ends too", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  bindEngine(null);
  const h = harness({ threads: THREADS });
  let looks = 0;
  const all = h.ctx.db.all.bind(h.ctx.db);
  h.ctx.db.all = ((sql: string, ...args: never[]) => {
    if (sql.includes("AS person FROM engine_thread_queue")) looks++;
    return all(sql, ...args);
  }) as typeof h.ctx.db.all;
  const f: Fake = { calls: [], haveKey: true, accountsDown: false };
  const closing: Array<Promise<void>> = [];
  const first: EngineHostSeam = {
    ...hostFor(scriptedProvider({ script: say }), f),
    session: { source: {} as never, reportMiss: () => undefined, mcp: {} as never },
    keyHeld: () => false,
    closing: (d) => {
      closing.push(d);
    },
  };
  delete (first as { openSession?: unknown }).openSession;
  hostSeams.setEngineHost(first);
  assert.ok(await ensureRuntime(h.ctx));
  hostSeams.setEngineHost(hostFor(scriptedProvider({ script: say }), f)); // the second starts
  hostSeams.setEngineHost(null); // the second stops
  hostSeams.setEngineHost(first); // and the wiring hands the seam back to the first, which still runs
  looks = 0;
  t.mock.timers.tick(5_000);
  assert.equal(looks, 1, "the first still looks for its people's keys");
  assert.equal(closing.length, 0, "and nothing of it was closed");
  hostSeams.setEngineHost(null); // the first stops: it holds the seam, so nobody calls its retire
  assert.ok(closing.length > 0, "the host half is told what to wait for");
  await Promise.all(closing);
  t.mock.timers.tick(5_000);
  assert.equal(looks, 1, "its database is closed now, so it must not be read");
  assert.equal(first.retire, undefined, "what it had left is closed once");
});

test("a stopped turn a dead host left, closed by the sweep while another reply runs: the busy count stays 1, and the dead turn's record says cancelled, not running", async () => {
  bindEngine(null);
  const h = harness({ threads: THREADS });
  let release = (): void => undefined;
  const held = new Promise<void>((r) => {
    release = r;
  });
  const p = scriptedProvider({
    script: say,
    beforeEvent: async (i) => {
      if (i === 0) await held;
    },
  });
  const f: Fake = { calls: [], haveKey: true, accountsDown: false };
  const counts: number[] = [];
  hostSeams.setEngineHost(
    recording(f, p, h, {
      turns: (n) => {
        counts.push(n);
      },
      postAs: async () => ({}),
    }),
  );
  const engine = (await ensureRuntime(h.ctx))!;
  // a reply is running in another chat
  engine.openThread({
    id: "thr_live",
    kind: "chat",
    starter: "usr_dana",
    agents: [{ id: "agt_intake", mode: "lead" }],
  });
  engine.receive({ threadId: "thr_live", author: { kind: "person", id: "usr_dana" }, body: "write it" });
  await until(() => p.sessions.length === 1);
  assert.equal(counts.at(-1), 1);
  // a dead host's turn the person stopped before the host died: its row says stopping
  const { turnId } = deadTurn(h, { touched: false });
  h.db.run("UPDATE engine_thread_queue SET state = 'stopping' WHERE thread_id = ?", THREAD);
  const { recoverStale } = await import("../runtime.ts");
  await recoverStale(h.ctx, engine);
  await until(() =>
    h.db
      .all("SELECT state FROM engine_turns WHERE turn_id = ?", turnId)
      .some((r) => (r as { state: string }).state === "cancelled"),
  );
  assert.equal(counts.at(-1), 1, "the reply still running keeps the server busy: an update must not stop it");
  release();
  await engine.idle("thr_live");
  hostSeams.setEngineHost(null);
});

test("a turn the Space's AI policy refuses (no model named, on a provider that picks its own) fails with the policy's words and a model to pick, and never parks the agent", async () => {
  bindEngine(null);
  const h = harness({ threads: THREADS });
  const p = scriptedProvider({ script: say });
  const f: Fake = { calls: [], haveKey: true, accountsDown: false };
  let policyOn = true;
  const base = hostFor(p, f);
  hostSeams.setEngineHost({
    ...base,
    async call(cap, input, as) {
      if (cap === "engine.spend.agent_gate") return {}; // no money limit here
      // the resolver refuses as the real one does: a HostError, the code under .error
      if (cap === "engine.account.resolve" && policyOn)
        throw Object.assign(new Error("refused"), {
          error: { code: "permission.provider_label", message: "x", details: { reason: "policy_model" } },
        });
      return base.call(cap, input, as);
    },
  });
  const engine = (await ensureRuntime(h.ctx))!;
  engine.openThread({ id: "thr_pol", kind: "chat", starter: "usr_dana", agents: [{ id: "agt_intake", mode: "lead" }] });
  for (let i = 0; i < 4; i++) {
    engine.receive({ threadId: "thr_pol", author: { kind: "person", id: "usr_dana" }, body: `try ${i}` });
    await engine.idle("thr_pol");
  }
  const failed = engine.turns("thr_pol");
  assert.deepEqual(
    failed.map((t) => t.error?.code),
    ["engine.policy_model", "engine.policy_model", "engine.policy_model", "engine.policy_model"],
    "each message ran and said so; none was held back",
  );
  assert.match(failed[0]!.error?.message ?? "", /only allows certain AI models/);
  assert.equal(p.sessions.length, 0, "nothing was sent");
  policyOn = false;
  engine.receive({ threadId: "thr_pol", author: { kind: "person", id: "usr_dana" }, body: "now" });
  await engine.idle("thr_pol");
  assert.equal(engine.turns("thr_pol").at(-1)?.state, "completed", "the agent was never parked");
  hostSeams.setEngineHost(null);
});

// The Space's AI rule at the last moment: whatever chose the account or the model, a turn the rule does not allow opens no engine session.
for (const rule of [{ allowedProviders: ["openai"] }, { allowedModels: ["gpt-5"] }]) {
  test(`a turn the Space's rule does not allow never reaches an engine (${Object.keys(rule)[0]})`, async () => {
    bindEngine(null);
    const h = harness({ threads: THREADS });
    ensureExtra(h.ctx.db);
    for (const [key, value] of Object.entries(rule))
      h.ctx.db.run("INSERT INTO engine_policy (key, value, updated_at) VALUES (?, ?, 0)", key, JSON.stringify(value));
    const f: Fake = { calls: [], haveKey: true, accountsDown: false };
    const provider = scriptedProvider({ script: say });
    hostSeams.setEngineHost(hostFor(provider, f));
    const engine = (await ensureRuntime(h.ctx))!;
    await Promise.allSettled([handlers["engine.stop"]!(h.ctx as never, { threadId: THREAD } as never)]);
    const failed: string[] = [];
    engine.subscribe((e) => {
      if (e.type === "turn.failed") failed.push(e.code);
    });
    engine.receive({ threadId: THREAD, author: { kind: "person", id: "usr_dana" }, body: "hello" });
    await engine.idle(THREAD);
    assert.equal(provider.specs.length, 0);
    assert.deepEqual(failed, ["engine.policy_model"]);
    hostSeams.setEngineHost(null);
  });
}

// Background jobs (titles, memory, "ask the Space") open an engine without going through a chat: the rule holds there too.
test("a background job the Space's rule does not allow never reaches an engine", async () => {
  bindEngine(null);
  const h = harness({ threads: THREADS });
  ensureExtra(h.ctx.db);
  h.ctx.db.run("INSERT INTO engine_policy (key, value, updated_at) VALUES ('allowedProviders', '[\"openai\"]', 0)");
  const provider = scriptedProvider({ script: say });
  hostSeams.setEngineHost(hostFor(provider, { calls: [], haveKey: true, accountsDown: false }));
  await ensureRuntime(h.ctx);
  const account = {
    ref: "#Team_Key",
    driver: "api_loop",
    provider: "anthropic",
    kind: "api_key",
    payer: "usr_dana",
    reason: "starter",
  } as const;
  await assert.rejects(
    completerOf()!({ account, model: "claude-sonnet-5-5", prompt: "Name this chat." }),
    /it only allows openai/,
  );
  assert.equal(provider.specs.length, 0);
  hostSeams.setEngineHost(null);
});

test("when a chat's label cannot be read, and the rule depends on labels, nothing is sent; a job that is no chat still runs", async () => {
  const provider = scriptedProvider({ script: say });
  const open = withSpaceRule(provider.openSession, {
    rule: () => ({ labelProviders: { restricted: ["openai"] } }),
    labelOf: () => Promise.reject(new Error("not read")),
  });
  const spec = (threadId: string) =>
    ({
      threadId,
      agent: { id: "a", mode: "lead" },
      asker: "usr_dana",
      turnId: "trn_1",
      traceId: "0".repeat(32),
      account: { provider: "anthropic" },
    }) as never;
  await assert.rejects(
    open(spec("thr_0190aaaa")),
    (e: Error & { code?: string }) => e.code === "engine.policy_model" && /could not check/.test(e.message),
  );
  assert.equal(provider.specs.length, 0);
  await assert.rejects(
    open(spec("oneshot_abc")),
    (e: Error & { code?: string }) => e.code === "engine.policy_model",
    "a job that does not say what it reads",
  );
  await open({ ...(spec("oneshot_abc") as object), chats: [] } as never);
  await open(spec("thr_stepabc"));
  assert.equal(provider.specs.length, 2);
});

test("a chat that runs on the person's own computer keeps their own sign-in, although this server does not hold their key", async () => {
  const thread = "thr_owncomputer";
  const h = harness({ threads: [{ ...THREADS[0]!, threadId: thread }] });
  const p = scriptedProvider({ script: say });
  const f: Fake = { calls: [], haveKey: true, accountsDown: false };
  const host = hostFor(p, f);
  hostSeams.setEngineHost({
    ...host,
    keyHeld: () => false,
    call: async (cap, input, as) =>
      cap === "engine.placement.decide"
        ? { placement: "device" }
        : cap === "engine.accounts.list"
          ? { accounts: [{ ref: "#Dana_Anthropic", driver: "claude_code", kind: "subscription", mine: true }] }
          : host.call(cap, input, as),
  });
  const engine = (await ensureRuntime(h.ctx))!;
  await handlers["engine.stop"]!(h.ctx as never, { threadId: thread } as never);
  engine.receive({ threadId: thread, author: { kind: "person", id: "usr_dana" }, body: "hello" });
  await engine.idle(thread);
  // one question only: no other account is looked for
  assert.equal(f.calls.filter((c) => c.cap === "engine.account.resolve").length, 1);
  assert.equal(p.specs[0]?.account?.ref, "#Dana_Anthropic");
  hostSeams.setEngineHost(null);
});

test("a connected AI account closes the old no-account item even when it is past the first page", async () => {
  const canceled: string[] = [];
  const base = hostFor(scriptedProvider({ script: say }), { calls: [], haveKey: true, accountsDown: false });
  hostSeams.setEngineHost({
    ...base,
    async call(cap, input) {
      const i = input as { cursor?: string; taskId?: string };
      if (cap === "tasks.list")
        return i.cursor
          ? { tasks: [{ id: "tsk_old", title: "Add a key so your agent can answer", assigned: { kind: "person", id: "usr_dana" } }] }
          : { tasks: [{ id: "tsk_other", title: "Something else" }], next: "200" };
      if (cap === "engine.accounts.list") return { accounts: [{ status: "ok" }] };
      if (cap === "tasks.transition") canceled.push(i.taskId!);
      return {};
    },
  });
  assert.deepEqual(await closeNoAccountTasks({ run: () => ({ changes: 0 }) } as never), ["tsk_old"]);
  assert.deepEqual(canceled, ["tsk_old"]);
  hostSeams.setEngineHost(null);
});

test("a turn that still fails as locked after the key arrived is tried once more, not every 5 seconds", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  bindEngine(null);
  const h = harness({ threads: THREADS });
  const p = scriptedProvider({ script: [{ type: "error", code: "engine.vault_locked", message: "Your Vault is locked on this computer." }] });
  const f: Fake = { calls: [], haveKey: true, accountsDown: false };
  let held = false;
  hostSeams.setEngineHost({ ...hostFor(p, f), keyHeld: () => held });
  const engine = (await ensureRuntime(h.ctx))!;
  engine.openThread({ id: THREAD, kind: "chat", starter: "usr_dana", agents: [{ id: "agt_intake", mode: "lead" }] });
  engine.receive({ threadId: THREAD, author: { kind: "person", id: "usr_dana" }, body: "hello" });
  await engine.idle(THREAD);
  assert.equal(engine.parkedLocked().length, 1, "parked once");
  held = true; // the key arrives, and it is the wrong one
  for (let i = 0; i < 6; i++) {
    t.mock.timers.tick(5_000);
    await engine.idle(THREAD);
  }
  assert.equal(p.sessions.length, 2, "the first turn and one retry");
  held = false; // taken away and handed over again: one more try
  t.mock.timers.tick(5_000);
  held = true;
  t.mock.timers.tick(5_000);
  await engine.idle(THREAD);
  assert.equal(p.sessions.length, 3, "a key handed over again is tried again");
  hostSeams.setEngineHost(null);
});
