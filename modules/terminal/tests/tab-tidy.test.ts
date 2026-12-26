// Cleaning up agent tabs: a tab an agent opened closes by itself (5 minutes after its job ends, a day after its last use); a tab a person opened, holds or is looking at, and one with work, never does.
import test from "node:test";
import assert from "node:assert/strict";
import { consumers, handlers, periodic } from "../impl.ts";
import { tidyTabs } from "../tab-tidy.ts";
import { bindHost, bindPlace, bindWorkspaces } from "../projections.ts";
import type { TermCtx } from "../projections.ts";
import { rawDbOf, scopedDb } from "../../../host/src/ctx/db.ts";
import { codeOf, eventErrors, fakeHost, harness, reset } from "../fixtures/harness.ts";

type Call = (ctx: TermCtx, input: object) => Promise<{ terminalId: string; terminal: { terminalId: string } }>;
const h = handlers as unknown as Record<string, Call>;
const MIN = 60_000;
const HOUR = 60 * MIN;
let keys = 0;
const idem = (): string => `idem_tidy_${++keys}`;

const lookups = async (cap: string, input: unknown): Promise<unknown> => {
  const id = input as { threadId?: string; agentId?: string };
  if (cap === "threads.get")
    return {
      thread: { threadId: id.threadId, kind: id.threadId === "thr_help" ? "helper" : "chat", ...(id.threadId === "thr_help" ? { parentThreadId: "thr_lead" } : {}), agents: [{ agentId: "agt_dex" }] },
    };
  if (cap === "agents.get") return { agent: { agentId: id.agentId, name: "Dex", ownerId: "usr_dana", kind: "teammate" } };
  return undefined;
};

/** As the server does it: every call and every run of a repeating job gets a new handle on the same database, so nothing may be remembered on the handle. */
const nextRun = (ctx: TermCtx): TermCtx => ({ ...ctx, db: scopedDb("terminal", rawDbOf(ctx.db)!, "0".repeat(32)) });

function setup() {
  reset();
  const hn = harness();
  const host = fakeHost({ "echo hi": { exitCode: 0, output: "hi" } });
  bindHost(host.host);
  bindWorkspaces(true);
  bindPlace(async () => ({ team: true, agentComputer: false, runsOn: "space" as const }));
  const agent = (thread: string): TermCtx => ({
    ...hn.as({ kind: "agent", id: "agt_dex" }, "usr_dana", "run_1"),
    thread,
    call: lookups as never,
  });
  const person: TermCtx = { ...hn.ctx, call: lookups as never };
  const run = async (thread: string, session?: string): Promise<string> =>
    (await h["terminal.run"]!(agent(thread), { command: "echo hi", idempotencyKey: idem(), ...(session ? { session } : {}) }))
      .terminalId;
  const sweep = () => periodic["terminal.tab_tidy"].run(nextRun(person));
  const open = (id: string): boolean => hn.rows("SELECT closed_at FROM terminal_sessions WHERE terminal_id = ?", id)[0]?.["closed_at"] === null;
  const ended = (threadId: string) =>
    consumers["terminal.tab_thread_closed"].run(person, { payload: { threadId } });
  const turnOver = (threadId: string) =>
    consumers["terminal.tab_helper_ended"].run(person, { payload: { threadId } });
  return { hn, host, agent, person, run, sweep, open, ended, turnOver };
}

test("a helper tab closes 5 minutes after the helper ends, and the program it closed is closed once", async () => {
  const s = setup();
  const help = await s.run("thr_help");
  const lead = await s.run("thr_lead", "build");
  s.turnOver("thr_help");
  s.turnOver("thr_lead");
  s.hn.advance(4 * MIN);
  await s.sweep();
  assert.equal(s.open(help), true, "not yet");
  s.hn.advance(2 * MIN);
  await s.sweep();
  assert.equal(s.open(help), false);
  assert.equal(s.open(lead), true, "a chat that only finished a turn keeps its tab");
  assert.equal(s.host.count("close"), 1);
  const closed = s.hn.named("terminal.closed");
  assert.equal(closed.length, 1);
  assert.deepEqual(eventErrors("terminal.closed", closed[0]!.payload), []);
});

test("an agent tab closes 5 minutes after its chat is closed; used again from another chat it stays", async () => {
  const s = setup();
  const gone = await s.run("thr_lead", "build");
  const reused = await s.run("thr_lead", "server");
  s.ended("thr_lead");
  assert.equal(await s.run("thr_next", "server"), reused);
  s.hn.advance(6 * MIN);
  await s.sweep();
  assert.equal(s.open(gone), false);
  assert.equal(s.open(reused), true);
});

test("an idle agent tab closes the next day", async () => {
  const s = setup();
  const id = await s.run("thr_lead");
  s.hn.advance(23 * HOUR);
  await s.sweep();
  assert.equal(s.open(id), true);
  s.hn.advance(2 * HOUR);
  await s.sweep();
  assert.equal(s.open(id), false);
});

test("a tab a person opened is never closed", async () => {
  const s = setup();
  const typed = await h["terminal.open"]!(s.person, { host: "agent_computer", agentId: "agt_dex", idempotencyKey: idem() });
  const own = await h["terminal.open"]!(s.person, { own: true, agentId: "agt_dex", idempotencyKey: idem() });
  s.hn.advance(72 * HOUR);
  await s.sweep();
  assert.equal(s.open(typed.terminal.terminalId), true);
  assert.equal(s.open(own.terminal.terminalId), true);
});

test("a tab with work running, a hold, a line watch or a person looking is left open", async () => {
  const s = setup();
  const running = await s.run("thr_lead", "running");
  const program = await s.run("thr_lead", "program");
  const held = await s.run("thr_lead", "held");
  const watched = await s.run("thr_lead", "watched");
  const looked = await s.run("thr_lead", "looked");
  s.hn.db.run("UPDATE terminal_sessions SET state = ? WHERE terminal_id = ?", "running", running);
  const status = s.host.host.status.bind(s.host.host);
  s.host.host.status = async (ids) =>
    (await status(ids)).map((r) => (r.terminalId === program ? { ...r, state: "running" as const } : r));
  s.hn.advance(25 * HOUR);
  s.hn.db.run("INSERT INTO terminal_hold (terminal_id, person_id, since, seen) VALUES (?, ?, ?, ?)", held, "usr_dana", s.hn.clock.t, s.hn.clock.t);
  s.hn.db.run(
    "INSERT INTO terminal_line_watches (watch_id, terminal_id, run_id, armer, needle, skip, after, boot, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    "w1", watched, "run_1", "agt_dex", "ready", "", 0, "b", s.hn.clock.t, s.hn.clock.t + HOUR,
  );
  await h["terminal.read"]!(nextRun(s.person), { terminalId: looked });
  await s.sweep();
  for (const id of [running, program, held, watched, looked]) assert.equal(s.open(id), true, id);
  s.hn.advance(11 * MIN);
  await s.sweep();
  assert.equal(s.open(looked), false, "ten minutes after the last look it is idle again");
});

test("a tab with a live view open is left open", async () => {
  const s = setup();
  const id = await s.run("thr_lead");
  s.hn.advance(25 * HOUR);
  const closed: string[] = [];
  const act = { busy: async () => false, close: async () => void closed.push(id) };
  await tidyTabs(s.person, { ...act, watched: () => true });
  assert.deepEqual(closed, []);
  await tidyTabs(s.person, { ...act, watched: () => false });
  assert.deepEqual(closed, [id]);
});

test("a workspace holds at most 30 open tabs for a person, said in plain words", async () => {
  const s = setup();
  for (let i = 0; i < 30; i++) await s.run("thr_lead", `tab${i}`);
  await assert.rejects(
    () => s.run("thr_lead", "one-more"),
    (e: unknown) => {
      const err = (e as { error: { message: string; details?: { reason?: string } } }).error;
      assert.equal(codeOf(e), "validation.precondition_failed");
      assert.equal(err.details?.reason, "too_many_tabs");
      assert.match(err.message, /30 terminal tabs open.*Close one/);
      return true;
    },
  );
});

test("a chat that goes on before the five minutes are over keeps its tab", async () => {
  const s = setup();
  const id = await s.run("thr_lead");
  s.ended("thr_lead");
  s.hn.advance(MIN);
  consumers["terminal.tab_thread_resumed"].run(s.person, { payload: { threadId: "thr_lead" } });
  s.hn.advance(6 * MIN);
  await s.sweep();
  assert.equal(s.open(id), true);
});

test("a tab that gets a command while another is closing is not closed", async () => {
  const s = setup();
  await s.run("thr_lead", "one");
  await s.run("thr_lead", "two");
  s.hn.advance(25 * HOUR);
  const closed: string[] = [];
  await tidyTabs(s.person, {
    watched: () => false,
    busy: async () => false,
    close: async (x) => {
      closed.push(x.terminalId);
      s.hn.db.run("UPDATE terminal_sessions SET state = 'running' WHERE terminal_id <> ?", x.terminalId);
    },
  });
  assert.equal(closed.length, 1);
});
