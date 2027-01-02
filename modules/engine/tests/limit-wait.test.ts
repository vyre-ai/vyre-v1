// Work a full AI plan stopped, on the module's real tables and through server stops (thread j5p93vap): it waits, goes on by itself, ends on Stop, and is never lost or done twice.
import test from "node:test";
import assert from "node:assert/strict";
import { consumers, handlers, hostSeams, periodic } from "../impl.ts";
import { sqlJournal } from "../projections.ts";
import { firstTryOf } from "../first-try.ts";
import { until } from "../../../agent/src/turn-engine/harness.ts";
import type { DriverEvent } from "../../../agent/src/turn-engine/types.ts";
import { HOUR, THREAD, answer, full, world } from "../fixtures/wait-world.ts";

test("the server stops while work waits: the new one keeps the wait, starts the work when the plan is free, and answers once", async () => {
  const w = world((n, now) => (n === 1 ? full(now + 2 * HOUR) : answer));
  const free = w.h.clock.t + 2 * HOUR;
  await w.ask(await w.boot());
  assert.deepEqual([w.row()[0]!["state"], w.row()[0]!["held_until"]], ["queued", free]);
  assert.equal(
    w.h.named("turn.failed")[0]!.payload["waits"],
    free,
    "the log says it waits, so nobody reads it as over",
  );
  assert.equal((await w.list())[0]!.waitsUntil, free);
  await until(() => w.told().length === 1);
  assert.equal(w.told()[0]!.data["waits"], free, "the chat says so too");

  w.h.advance(HOUR);
  const b = await w.boot();
  await b.look();
  assert.equal(w.tries(), 1, "a restart is no reason to start early");
  await b.look(HOUR);
  await until(() => w.turns().at(-1)?.["state"] === "completed");
  assert.equal(w.tries(), 2);
  assert.equal(w.row().length, 1, "the same work, no copy of it");
  assert.equal(w.row()[0]!["state"], "done");
  await until(() => w.posts.some((p) => p.body === "Done."));
  assert.equal(
    (await w.list()).some((t) => t.waitsUntil !== undefined),
    false,
    "nothing says it waits any more",
  );
  const last = String(w.turns().at(-1)!["turn_id"]);
  assert.equal(firstTryOf(w.h.db, last), w.turns()[0]!["turn_id"], "in the list of work both tries are one entry");
  await b.look(HOUR);
  assert.equal(w.tries(), 2);
  hostSeams.setEngineHost(null);
});

test("Stop after a restart ends work that waits: everyone hears the turn they followed was stopped, and it never starts", async () => {
  const w = world((n, now) => (n === 1 ? full(now + 2 * HOUR) : answer));
  await w.ask(await w.boot());
  const turnId = String(w.turns()[0]!["turn_id"]);
  w.h.advance(HOUR);
  const b = await w.boot();
  await b.look();
  await handlers["engine.stop_all"]!(w.h.ctx as never, { threadId: THREAD } as never);
  assert.equal(w.row()[0]!["state"], "cancelled");
  await until(() => w.turns()[0]!["state"] === "cancelled");
  assert.deepEqual(
    w.h.named("turn.cancelled").map((e) => e.payload["turnId"]),
    [turnId],
  );
  await b.look(2 * HOUR);
  assert.equal(w.tries(), 1);
  hostSeams.setEngineHost(null);
});

test("the server stops again in the middle of the second try: the work is picked up or told, never silent", async () => {
  const w = world((n, now) => (n === 1 ? full(now + HOUR) : answer));
  await w.ask(await w.boot());
  // what a dead server leaves of a second try that had not used a tool
  const at = w.h.clock.t + HOUR;
  w.h.db.run("UPDATE engine_thread_queue SET state = 'running', turn_id = 'trn_try2' WHERE thread_id = ?", THREAD);
  w.h.db.run(
    `INSERT INTO engine_turns (turn_id, thread_id, agent_id, asker, account_ref, engine, model, placement, state, trace_id, run_id, qseq, started_at, ended_at, tokens_in, tokens_out, cost_micros, error, retry_of, row_qseq)
     VALUES ('trn_try2', ?, 'agt_intake', 'usr_dana', NULL, 'chat', '', 'host', 'running', 'tr', NULL, 99, ?, NULL, 0, 0, 0, NULL, NULL, ?)`,
    THREAD,
    at,
    w.row()[0]!["qseq"],
  );
  w.h.advance(HOUR + 60_000);
  const b = await w.boot();
  await b.look();
  await until(() => w.row()[0]!["state"] === "done");
  await until(() => w.turns().every((t) => t["state"] !== "running"));
  assert.equal(w.tries(), 2, "run once more, once");
  assert.equal(w.turns().at(-1)!["state"], "completed");
  assert.equal(
    firstTryOf(w.h.db, String(w.turns().at(-1)!["turn_id"])),
    w.turns()[0]!["turn_id"],
    "the list of work keeps one entry, so none stays open",
  );
  hostSeams.setEngineHost(null);
});

test("Try now on work that waits starts that work, and a second press makes no copy", async () => {
  const w = world((n, now) => (n === 1 ? full(now + 5 * HOUR) : answer));
  const s = await w.boot();
  await w.ask(s);
  const turnId = String(w.turns()[0]!["turn_id"]);
  await handlers["engine.turn.retry"]!(w.h.ctx as never, { turnId } as never);
  await s.engine.idle(THREAD);
  await until(() => w.turns().at(-1)?.["state"] === "completed");
  await handlers["engine.turn.retry"]!(w.h.ctx as never, { turnId } as never);
  await s.engine.idle(THREAD);
  assert.equal(w.tries(), 2);
  assert.equal(w.row().length, 1);
  hostSeams.setEngineHost(null);
});

test("another AI account arrives: work that waits starts at the server's next look, not hours later", async () => {
  const w = world((n, now) => (n === 1 ? full(now + 5 * HOUR) : answer));
  const s = await w.boot();
  await w.ask(s);
  await s.look(60_000);
  assert.equal(w.tries(), 1);
  const added = consumers["engine.signin_resume"] as { run: (c: unknown, e: unknown) => Promise<unknown> };
  await added.run(w.h.ctx, { name: "provider.added", payload: {} });
  await s.look();
  await until(() => w.turns().at(-1)?.["state"] === "completed");
  assert.equal(w.tries(), 2);
  hostSeams.setEngineHost(null);
});

test("a chat whose work waits reads as waiting in the side bar, not as failed", async () => {
  const w = world((_n, now) => full(now + HOUR));
  await w.ask(await w.boot());
  const states = async () =>
    (
      (await handlers["engine.thread_states"]!(w.h.ctx as never, { threadIds: [THREAD] } as never)) as {
        states: Array<{ state: string }>;
      }
    ).states.map((s) => s.state);
  assert.deepEqual(await states(), ["waiting"]);
  hostSeams.setEngineHost(null);
});

test("a plan that stays full: the chat hears of the wait once, however often the work is tried", async () => {
  const w = world((n, now) => (n < 4 ? full(now + HOUR) : answer));
  const s = await w.boot();
  await w.ask(s);
  for (let i = 0; i < 3; i++) await s.look(HOUR);
  await until(() => w.posts.some((p) => p.body === "Done."));
  assert.equal(w.tries(), 4);
  assert.equal(w.told().length, 1);
  hostSeams.setEngineHost(null);
});

test("work that becomes due starts at once, also while another agent of the chat is in the middle of a long answer", async () => {
  const SOON = 2_000; // shorter than the server's hold on a chat, which the test's clock does not renew
  let letGo = (): void => {};
  const long = new Promise<void>((r) => (letGo = r));
  const w = world(
    (n, now) => (n === 1 ? full(now + SOON) : answer),
    (n) => (n === 2 ? long : undefined), // the other agent's answer
  );
  const s = await w.boot();
  await w.ask(s);
  s.engine.engage(THREAD, { id: "agt_books", mode: "listen" });
  s.engine.wake(THREAD, "agt_books", { about: "test", from: "usr_dana" });
  await until(() => w.tries() === 2);
  w.h.advance(SOON);
  await periodic["engine.runtime"].run(w.h.ctx);
  await until(() => w.row()[0]!["state"] === "done");
  assert.equal(w.row()[1]!["state"], "running", "the other agent still writes");
  letGo();
  await s.engine.idle(THREAD);
  hostSeams.setEngineHost(null);
});

test("a wake that comes again by its own clock is not kept as waiting work", async () => {
  const w = world((n, now) => (n === 1 ? full(now + HOUR) : answer));
  const s = await w.boot();
  await w.open();
  s.engine.wake(THREAD, "agt_intake", { about: "test", from: "usr_dana", ownClock: true });
  await s.engine.idle(THREAD);
  await until(() => w.h.named("turn.failed").length === 1);
  assert.deepEqual([w.row()[0]!["state"], w.row()[0]!["held_until"]], ["done", null]);
  await s.look(2 * HOUR);
  assert.equal(w.tries(), 1);
  hostSeams.setEngineHost(null);
});

test("a sign-in Vyre renews by itself is not a new account: waiting work stays where it is", async () => {
  const w = world((_n, now) => full(now + 5 * HOUR));
  const s = await w.boot();
  await w.ask(s);
  const free = w.row()[0]!["held_until"];
  const arrive = (payload: Record<string, unknown>) =>
    (consumers["engine.signin_resume"] as { run: (c: unknown, e: unknown) => Promise<unknown> }).run(w.h.ctx, {
      name: "vault.item_updated",
      payload,
    });
  for (let i = 0; i < 5; i++) {
    await arrive({ itemId: "vit_x", kind: "ai_subscription", refreshed: true });
    await s.look(60_000);
  }
  assert.equal(w.tries(), 1);
  assert.equal(w.row()[0]!["held_until"], free);
  hostSeams.setEngineHost(null);
});

test("one agent waits and another one really failed: the side bar shows the failure", async () => {
  const w = world((n, now) =>
    n === 1 ? full(now + 5 * HOUR) : [{ type: "error", code: "provider.bad_request", message: "broken" }],
  );
  const s = await w.boot();
  await w.ask(s);
  s.engine.engage(THREAD, { id: "agt_books", mode: "listen" });
  s.engine.wake(THREAD, "agt_books", { about: "test", from: "usr_dana" });
  await s.engine.idle(THREAD);
  await until(() => w.turns().at(-1)?.["state"] === "failed" && w.turns().length === 2);
  const got = (await handlers["engine.thread_states"]!(w.h.ctx as never, { threadIds: [THREAD] } as never)) as {
    states: Array<{ state: string }>;
  };
  assert.deepEqual(
    got.states.map((x) => x.state),
    ["failed"],
  );
  hostSeams.setEngineHost(null);
});

test("an account that does not help: the chat is not told the same wait again, but it is told a new, later one", async () => {
  const start = { at: 0 };
  const w = world((n, now) => full(n < 3 ? (start.at ||= now + 5 * HOUR) : now + 5 * HOUR));
  const s = await w.boot();
  await w.ask(s);
  await until(() => w.told().length === 1);
  const added = consumers["engine.signin_resume"] as { run: (c: unknown, e: unknown) => Promise<unknown> };
  await added.run(w.h.ctx, { name: "provider.added", payload: {} });
  await s.look(60_000);
  assert.equal(w.tries(), 2, "the new account was tried");
  await s.look(5 * HOUR);
  assert.equal(w.tries(), 3);
  await until(() => w.told().length > 1);
  assert.deepEqual(
    w.told().map((b) => b.data["waits"]),
    [start.at, start.at + 60_000 + 5 * HOUR], // the look a minute later moved the clock
  );
  hostSeams.setEngineHost(null);
});

test("a plan that is full twice, days apart: every later try still knows what the first one did, and so does another chat's clean-up", async () => {
  const own = (id: string, name: string): DriverEvent => ({ type: "block", kind: "tool_call", payload: { id, name } });
  const w = world((n, now) =>
    n === 1
      ? [own("c1", "send_email"), own("c2", "send_invoice"), ...full(now + 72 * HOUR)]
      : n === 2
        ? [own("c1", "send_report"), ...full(now + 72 * HOUR)]
        : answer,
  );
  const s = await w.boot();
  await w.ask(s);
  const elsewhere = (turnId: string): void =>
    sqlJournal(w.h.ctx.db, () => w.h.clock.t).put({
      turnId,
      callId: "x1",
      threadId: "thr_other",
      name: "look",
      input: {},
      safety: "read",
      state: "started",
      at: w.h.clock.t,
    } as never);
  await s.look(72 * HOUR + 1000);
  assert.equal(w.tries(), 2);
  w.h.advance(71 * HOUR);
  elsewhere("t_other1"); // another chat works on while this one waits
  await s.look(HOUR + 1000);
  assert.equal(w.tries(), 3);
  const told = String((s.p.sessions[2]?.inputs[0] as { notice?: unknown } | undefined)?.notice ?? "");
  for (const step of ["send_email", "send_invoice", "send_report"]) assert.match(told, new RegExp(step), `${step} is on the list`);
  // once the work is over nothing keeps old steps
  w.h.advance(72 * HOUR);
  elsewhere("t_other2");
  const lists = (): string[] => w.h.rows("SELECT DISTINCT turn_id FROM engine_turn_journal").map((r) => String(r["turn_id"]));
  assert.deepEqual(
    lists().filter((id) => !id.startsWith("job:")), // the finished job is kept a week for "keep this" (turn-engine/jobs.ts)
    ["t_other2"],
  );
  w.h.advance(8 * 24 * HOUR);
  elsewhere("t_other3");
  assert.deepEqual(lists(), ["t_other3"], "and a week later the kept job is gone too");
  hostSeams.setEngineHost(null);
});

const spent: DriverEvent[] = [{ type: "error", code: "engine.goal_budget", message: "the budget is used up" }];
const budgetSays = (w: ReturnType<typeof world>, name: string, payload: Record<string, unknown>): Promise<unknown> =>
  (consumers["engine.budget_resume"] as { run: (c: unknown, e: unknown) => Promise<unknown> }).run(w.h.ctx, { name, payload });

test("an answer a goal's budget stopped goes on at the next look after the owner raises it, once, also when the server started again and the raise is told twice", async () => {
  let raised = false;
  const w = world(() => (raised ? answer : spent));
  const s = await w.boot();
  await w.ask(s);
  await until(() => w.told().length === 1);
  for (let i = 0; i < 6; i++) await s.look(Number(w.row()[0]!["held_until"]) - w.h.clock.t); // nobody answered yet: it looks again by itself
  assert.equal(w.row()[0]!["state"], "queued");
  assert.equal(w.told().length, 1, "the chat heard it once");
  const tries = w.tries();
  const b = await w.boot();
  await budgetSays(w, "goal.updated", { goalId: "gol_a", fields: ["title"] });
  await b.look();
  assert.equal(w.tries(), tries, "another change of the goal wakes nothing");
  raised = true;
  await budgetSays(w, "goal.updated", { goalId: "gol_a", fields: ["budget"] });
  await budgetSays(w, "goal.updated", { goalId: "gol_a", fields: ["budget"] });
  await b.look();
  await until(() => w.turns().at(-1)?.["state"] === "completed");
  await b.look(HOUR);
  assert.equal(w.tries(), tries + 1);
  assert.equal(w.row().length, 1);
  await until(() => w.posts.filter((p) => p.body === "Done.").length === 1);
  const last = String(w.turns().at(-1)!["turn_id"]);
  assert.equal(firstTryOf(w.h.db, last), w.turns()[0]!["turn_id"], "all tries are one entry in the list of work");
  hostSeams.setEngineHost(null);
});

test("a goal that ends lets its budget go, so the answer looks again; work that waits for a full plan is not touched by either", async () => {
  const w = world((n) => (n === 1 ? spent : answer));
  const s = await w.boot();
  await w.ask(s);
  await budgetSays(w, "goal.ended", { goalId: "gol_a", outcome: "done" });
  await s.look();
  await until(() => w.turns().at(-1)?.["state"] === "completed");
  const v = world((_n, now) => full(now + 5 * HOUR));
  const t = await v.boot();
  await v.ask(t);
  const free = v.row()[0]!["held_until"];
  await until(() => v.turns()[0]?.["state"] === "failed");
  await budgetSays(v, "goal.updated", { goalId: "gol_a", fields: ["budget"] });
  assert.equal(v.row()[0]!["held_until"], free);
  hostSeams.setEngineHost(null);
});

test("a raise that comes while the stopped try is still being closed lets the answer go on too", async () => {
  const w = world((n) => (n === 1 ? spent : answer));
  const s = await w.boot();
  await w.ask(s);
  await until(() => w.told().length === 1);
  // the moment in between: the work waits already, its try still reads as running
  w.h.db.run("UPDATE engine_turns SET state = 'running', error = NULL WHERE thread_id = ?", THREAD);
  assert.ok(Number(w.row()[0]!["held_until"]) > w.h.clock.t);
  await budgetSays(w, "goal.updated", { goalId: "gol_a", fields: ["budget"] });
  assert.equal(w.row()[0]!["held_until"], w.h.clock.t);
  await s.look();
  await until(() => w.tries() === 2);
  hostSeams.setEngineHost(null);
});

test("tries that waited for their turn at a goal's budget stay one entry of work, and a raise lets the answer look at once", async () => {
  let room = false;
  const w = world(() => (room ? answer : [{ type: "error", code: "engine.goal_budget_busy", message: "held" }]));
  const s = await w.boot();
  await w.ask(s);
  await s.look(15_000);
  const tries = w.tries();
  assert.ok(tries >= 2);
  assert.equal(w.told().length, 0, "the chat hears nothing about a wait of seconds");
  room = true;
  await budgetSays(w, "goal.updated", { goalId: "gol_a", fields: ["budget"] });
  await s.look();
  await until(() => w.turns().at(-1)?.["state"] === "completed");
  assert.equal(w.tries(), tries + 1);
  assert.equal(firstTryOf(w.h.db, String(w.turns().at(-1)!["turn_id"])), w.turns()[0]!["turn_id"]);
  hostSeams.setEngineHost(null);
});
