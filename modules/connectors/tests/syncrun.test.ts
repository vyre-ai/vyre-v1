// The pass behind sync_now: a scheduled sync_run asks the engine for each type and finishes the Run, a failing app fails the Run and shows in the log, and polling is one chain
// that a pause ends and a resume starts again.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isRunning, markRunning } from "../handlers/cadence.ts";
import { world } from "../fixtures/crm-world.ts";
import { SYNC_CONTINUE_MS } from "../handlers/sync.ts";
import type { RunReport, SyncEngine } from "../handlers/sync.ts";
import { SYNC_PASS_TOKEN } from "../projections.ts";
import type { ConnectorsCtx } from "../projections.ts";
import { ledgerSpec } from "../fixtures/crm.ts";

const SOURCES_SQL = readFileSync(new URL("../../sources/migrations/0001_sources.sql", import.meta.url), "utf8");

async function setup() {
  const w = world();
  w.k.tx.exec(SOURCES_SQL);
  const passes: { type: string; mode: string }[] = [];
  const state: { fail?: string; noConn?: number; more?: boolean; summary: string } = {
    summary: "Will create 4 records here.",
  };
  const engine = {
    run: async (_c, b, o): Promise<RunReport> => {
      passes.push({ type: b.type, mode: o.mode });
      if (state.noConn) {
        state.noConn--;
        throw { error: { code: "validation.not_found", message: "There is no such connection." } };
      }
      if (state.fail) throw { error: { code: "provider.unavailable", message: state.fail } };
      return {
        summary: state.summary,
        pulled: 4,
        pushed: 0,
        skipped: 0,
        conflicts: 0,
        dryRun: o.mode === "dry_run",
        ...(state.more ? { more: true } : {}),
      };
    },
  } as unknown as SyncEngine;
  w.k.deps.engine = engine;
  w.k.deps.missingWaitsMs = [0, 0, 0];
  const scheduled: { at: number | string; cap: string; input: any }[] = [];
  const ctx: ConnectorsCtx = {
    ...w.ctx,
    schedule: async (at, cap, input) => {
      scheduled.push({ at, cap, input });
      return `sch_${scheduled.length}`;
    },
  };
  await w.k.hs["sync_specs.apply"](ctx, { spec: ledgerSpec(), idempotencyKey: "r1" });
  return { ...w, ctx, passes, scheduled, state };
}
const finishes = (calls: { cap: string; input: any }[]) =>
  calls.filter((c) => c.cap === "runs.finish").map((c) => c.input);

test("sync_now schedules the pass; sync_run runs every type and finishes the Run", async () => {
  const w = await setup();
  assert.deepEqual(
    w.scheduled.filter((s) => s.cap === "connectors.sync_run").map((s) => s.input.runId),
    ["run_1", "run_2"],
    "apply started the first pull of both types",
  );
  const run = await w.k.hs["connectors.sync_run"](w.ctx, { runId: "run_2" });
  assert.equal(run.ok, true);
  assert.deepEqual(w.passes, [{ type: "person", mode: "incremental" }]);
  assert.deepEqual(
    finishes(w.calls).map((f) => [f.runId, f.status]),
    [["run_2", "succeeded"]],
  );
  assert.match(finishes(w.calls)[0].summary, /person: Will create 4 records here\./);
});

test("a large pull schedules its next group after the bounded continuation delay", async () => {
  const w = await setup();
  w.state.more = true;
  const before = w.scheduled.length;
  const now = w.k.clock.t;
  await w.k.hs["connectors.sync_run"](w.ctx, { runId: "run_2" });
  const continuation = w.scheduled
    .slice(before)
    .find((s) => s.cap === "connectors.sync_run" && s.input.runId === "run_2");
  assert.ok(continuation);
  assert.ok(Number(continuation.at) - now >= SYNC_CONTINUE_MS);
  assert.ok(Number(continuation.at) - now < SYNC_CONTINUE_MS + 10_000);
  assert.equal(SYNC_CONTINUE_MS, 5_000, "a large pull cannot call its connector more than once every five seconds");
});

test("a scheduled connector poll that still has pages waits before reading the next group", async () => {
  const w = await setup();
  w.state.more = true;
  w.k.tx.run("DELETE FROM cn_sync_running");
  const before = w.scheduled.length;
  const now = w.k.clock.t;
  await w.k.hs["connectors.sync_poll"](w.ctx, { type: "person" });
  const continuation = w.scheduled.slice(before).find((s) => s.cap === "connectors.sync_poll");
  assert.ok(continuation);
  const wait = Number(continuation.at) - now;
  assert.ok(wait >= SYNC_CONTINUE_MS, `poll continuation wait was ${wait} ms`);
  assert.ok(wait < SYNC_CONTINUE_MS + 10_000, `poll continuation wait was ${wait} ms`);
});

test("a failing app fails the Run, says why in the log, and the poll goes on", async () => {
  const w = await setup();
  w.state.fail = "The app answered 503.";
  const run = await w.k.hs["connectors.sync_run"](w.ctx, { runId: "run_2" });
  assert.equal(run.ok, false);
  assert.deepEqual(finishes(w.calls)[0], {
    runId: "run_2",
    status: "failed",
    error: { code: "provider.unavailable", message: "The app answered 503." },
  });
  const log = (await w.k.hs["sync_types.log"](w.ctx, { type: "person" })).entries;
  assert.equal(log[0]!.kind, "error");
  assert.match(log[0]!.summary, /sync of person failed: The app answered 503\./);
});

test("polling is one chain: a pass plans one poll, a poll plans the next, a pause ends it, a resume starts it", async () => {
  const w = await setup();
  await w.k.hs["connectors.sync_run"](w.ctx, { runId: "run_1" });
  await w.k.hs["connectors.sync_run"](w.ctx, { runId: "run_2" });
  const polls = () => w.scheduled.filter((s) => s.cap === "connectors.sync_poll");
  assert.deepEqual(
    polls().map((p) => p.input.type),
    ["org", "person"],
  );
  // a second pass before the poll is due plans nothing more
  const again = await w.k.hs["connectors.sync_now"](w.ctx, { type: "person", idempotencyKey: "second-pass" } as never);
  await w.k.hs["connectors.sync_run"](w.ctx, { runId: again.runId });
  assert.equal(polls().length, 2);
  // the poll runs a pass and plans the next one at the idle interval
  const before = w.passes.length;
  const ran = await w.k.hs["connectors.sync_poll"](w.ctx, { type: "person" });
  assert.equal(ran.ran, true);
  assert.equal(w.passes.length, before + 1);
  assert.equal(polls().length, 3);
  assert.equal((polls()[2]!.at as number) - (polls()[1]!.at as number) >= 0, true);
  // pause: the poll in flight does nothing and plans nothing
  await w.k.hs["sync_types.pause"](w.ctx, { type: "person" });
  const quiet = await w.k.hs["connectors.sync_poll"](w.ctx, { type: "person" });
  assert.equal(quiet.ran, false);
  assert.equal(polls().length, 3);
  await w.k.hs["sync_types.resume"](w.ctx, { type: "person" });
  assert.equal(polls().length, 4);
  assert.equal((await w.k.hs["connectors.sync_poll"](w.ctx, { type: "nothing" })).ran, false);
});

test("a dry run reports and plans no poll", async () => {
  const w = await setup();
  const now = w.scheduled.length;
  const r = await w.k.hs["connectors.sync_now"](w.ctx, {
    type: "person",
    mode: "dry_run",
    idempotencyKey: "d1",
  } as never);
  await w.k.hs["connectors.sync_run"](w.ctx, { runId: r.runId });
  assert.equal(w.scheduled.filter((s) => s.cap === "connectors.sync_poll").length, 0);
  assert.equal(w.scheduled.length, now + 1, "only the pass itself was scheduled");
});

test("a pass that cannot use the type's connection says why in plain words, not a bare 'no such connection'", async () => {
  const gone = await setup();
  gone.k.tx.run("DELETE FROM cn_connections");
  const a = await gone.k.hs["connectors.sync_run"](gone.ctx, { runId: "run_2" });
  assert.equal(a.ok, false);
  assert.match(a.summary, /connection for person was deleted: bind it to another connection first/);
  assert.deepEqual(gone.passes, [], "the engine was not asked");
  const log = (await gone.k.hs["sync_types.log"](gone.ctx, { type: "person" })).entries;
  assert.match(log[0]!.summary, /was deleted/);

  const foreign = await setup();
  foreign.k.tx.run("UPDATE cn_connections SET owner_kind = 'person', owner_id = 'usr_someone_else'");
  const b = await foreign.k.hs["connectors.sync_run"](foreign.ctx, { runId: "run_2" });
  assert.equal(b.ok, false);
  assert.match(b.summary, /belongs to someone else, so this pass could not use it/);
  assert.deepEqual(foreign.passes, []);
});

test("a pass told 'no such connection' for a connection that exists waits and asks again; it never ends as a missing connection", async () => {
  const brief = await setup();
  brief.state.noConn = 2;
  const ok = await brief.k.hs["connectors.sync_run"](brief.ctx, { runId: "run_2" });
  assert.equal(ok.ok, true, "the refusal was for a moment; the third ask went through");
  assert.equal(brief.passes.length, 3);
  const stuck = await setup();
  stuck.state.noConn = 99;
  const run = await stuck.k.hs["connectors.sync_run"](stuck.ctx, { runId: "run_2" });
  assert.equal(run.ok, false);
  assert.match(run.summary, /connection for person is there, but this pass could not use it just now/);
  assert.doesNotMatch(run.summary, /no such connection/i);
  assert.equal(stuck.passes.length, 4, "the first ask and three more");
  const poll = await stuck.k.hs["connectors.sync_poll"](stuck.ctx, { type: "person" });
  assert.equal(poll.ran, false);
  const log = (await stuck.k.hs["sync_types.log"](stuck.ctx, { type: "person" })).entries;
  assert.doesNotMatch(log[0]!.summary, /no such connection/i);
});

test("a pass for a person's connection that someone else runs says the connection belongs to someone else", async () => {
  const w = await setup();
  w.state.noConn = 99;
  w.k.tx.run("UPDATE cn_connections SET owner_kind = 'person', owner_id = 'usr_other'");
  const other = { ...w.ctx, actor: "usr_me" } as ConnectorsCtx;
  w.k.tx.run("DELETE FROM cn_sync_running"); // the first pulls the apply asked for are over: no other pass is on its way on this connection
  const poll = await w.k.hs["connectors.sync_poll"](other, { type: "person" });
  assert.equal(poll.ran, false);
  const log = (await w.k.hs["sync_types.log"]({ ...w.ctx, actor: "usr_other" } as ConnectorsCtx, { type: "person" }))
    .entries;
  assert.match(log[0]!.summary, /belongs to someone else/);
});

const asServer = (
  w: Awaited<ReturnType<typeof setup>>,
  jobs: { cap: string; input: unknown; as: string | undefined }[],
  refuse?: string,
) =>
  ({
    ...w.ctx,
    actor: "svc_host",
    trusted: true,
    schedule: async (_at: number | string, cap: string, input: unknown, opts?: { as?: string }) => {
      if (refuse) throw { error: { message: refuse } };
      jobs.push({ cap, input, as: opts?.as });
      return "sch_x";
    },
  }) as unknown as ConnectorsCtx;

test("a poll queued as the server before the update is handed to the person who set the sync up, and the server never runs the pass", async () => {
  const w = await setup();
  w.k.tx.run("UPDATE cn_sync_specs SET applied_by = 'usr_dana'");
  const jobs: { cap: string; input: unknown; as: string | undefined }[] = [];
  const before = w.passes.length;
  const out = await w.k.hs["connectors.sync_poll"](asServer(w, jobs), { type: "person" });
  assert.equal(out.ran, false);
  assert.deepEqual(jobs, [{ cap: "connectors.sync_poll", input: { type: "person" }, as: "usr_dana" }]);
  assert.equal(w.passes.length, before, "the engine was not asked");
});

test("a run queued as the server is handed over the same way; one nobody can run ends failed in plain words", async () => {
  const w = await setup();
  w.k.tx.run("UPDATE cn_sync_specs SET applied_by = 'usr_dana'");
  const jobs: { cap: string; input: unknown; as: string | undefined }[] = [];
  const before = w.passes.length;
  const ok = await w.k.hs["connectors.sync_run"](asServer(w, jobs), { runId: "run_2" });
  assert.equal(ok.ok, true);
  assert.deepEqual(jobs, [{ cap: "connectors.sync_run", input: { runId: "run_2" }, as: "usr_dana" }]);
  assert.equal(w.passes.length, before);
  const sorry = "Syncing is paused: Dana set this up and can no longer run it. An admin can take it over.";
  const none: { cap: string; input: unknown; as: string | undefined }[] = [];
  const stopped = await w.k.hs["connectors.sync_run"](asServer(w, none, sorry), { runId: "run_2" });
  assert.equal(stopped.ok, false);
  assert.equal(stopped.summary, sorry);
  assert.deepEqual(finishes(w.calls).at(-1), {
    runId: "run_2",
    status: "failed",
    error: { code: "provider.unavailable", message: sorry },
  });
  assert.equal(w.passes.length, before);
  assert.equal(
    w.k.tx.all("SELECT * FROM cn_sync_running").length,
    0,
    "a pass that ended here leaves no running mark: the connection's polls are not held for 30 minutes",
  );
});

test("a pass that cannot be scheduled leaves no running mark, and a mark from a stopped process is gone at the first use after the start", async () => {
  const w = await setup();
  w.k.tx.run("DELETE FROM cn_sync_running");
  const failing: ConnectorsCtx = {
    ...w.ctx,
    schedule: async () => {
      throw new Error("the queue is not there");
    },
  };
  await assert.rejects(
    w.k.hs["connectors.sync_now"](failing, { type: "person", idempotencyKey: "nomark-1" } as never),
    (e: any) => e.error?.code === "provider.unavailable" && /could not be queued/.test(e.error?.message),
  );
  assert.equal(w.k.tx.all("SELECT * FROM cn_sync_running").length, 0, "nothing will run the pass: no mark");
  const ended = finishes(w.calls).at(-1);
  assert.equal(ended.status, "failed", "the Run does not stay started for ever");
  assert.match(ended.error.message, /could not be queued/);
  // a process that stopped mid-pass leaves its mark in the database; the next process does not wait for it
  const later = world();
  later.k.tx.exec(
    "CREATE TABLE IF NOT EXISTS cn_sync_running (connection_id TEXT PRIMARY KEY, started_at INTEGER NOT NULL)",
  );
  later.k.tx.run("INSERT INTO cn_sync_running VALUES ('con_dead', ?)", later.k.clock.t);
  assert.equal(
    isRunning(later.k.tx, "con_dead", later.k.clock.t),
    false,
    "a mark from before this start is not waited for",
  );
  markRunning(later.k.tx, "con_live", later.k.clock.t);
  assert.equal(isRunning(later.k.tx, "con_live", later.k.clock.t), true, "a mark made in this process still counts");
});

test("a poll the server cannot hand to anyone ends its chain and says why, instead of failing every few minutes", async () => {
  const w = await setup();
  w.k.tx.run("UPDATE cn_sync_specs SET applied_by = 'svc_host'");
  w.k.tx.run("UPDATE cn_synced_types SET created_by = NULL");
  const jobs: { cap: string; input: unknown; as: string | undefined }[] = [];
  const out = await w.k.hs["connectors.sync_poll"](asServer(w, jobs), { type: "person" });
  assert.equal(out.ran, false);
  assert.deepEqual(jobs, []);
  assert.equal(
    w.k.tx.all(
      "SELECT * FROM cn_sync_poll WHERE sync_type_id = (SELECT sync_type_id FROM cn_synced_types WHERE type = 'person')",
    ).length,
    0,
    "no poll is left waiting: the cadence plans the type again when someone can run it",
  );
  const log = (await w.k.hs["sync_types.log"](w.ctx, { type: "person" })).entries;
  assert.match(log[0]!.summary, /^Syncing is paused/);
});

test("a poll that finds another pass on its way on the same connection waits its turn and looks again in a few seconds", async () => {
  const w = await setup();
  const before = w.passes.length;
  const poll = await w.k.hs["connectors.sync_poll"](w.ctx, { type: "person" });
  assert.equal(poll.ran, false);
  assert.equal(w.passes.length, before, "no second pass on the connection");
  const next = w.k.tx.get<{ at: number }>(
    "SELECT at FROM cn_sync_poll WHERE sync_type_id = (SELECT sync_type_id FROM cn_synced_types WHERE type = 'person')",
  )!;
  assert.ok(next.at > w.k.clock.t && next.at - w.k.clock.t < 30_000, "the poll was planned again soon");
});

test("a sync that cannot be queued does not clear the mark of a pass that is live on the same connection", async () => {
  const w = await setup();
  w.k.tx.run("DELETE FROM cn_sync_running");
  const conn = w.k.tx.get<{ connection_id: string }>(
    "SELECT connection_id FROM cn_synced_types WHERE type = 'person'",
  )!.connection_id;
  markRunning(w.k.tx, conn, w.k.clock.t); // a pass that is running
  const failing: ConnectorsCtx = {
    ...w.ctx,
    schedule: async () => {
      throw new Error("the queue is not there");
    },
  };
  await assert.rejects(
    w.k.hs["connectors.sync_now"](failing, { type: "person", idempotencyKey: "live-1" } as never),
    (e: any) => e.error?.code === "provider.unavailable",
  );
  assert.equal(isRunning(w.k.tx, conn, w.k.clock.t), true, "the live pass keeps its mark");
});

test("the pass token is made from random bytes, long and not guessable from the time", () => {
  assert.match(SYNC_PASS_TOKEN, /^sp_[0-9a-f]{48}$/);
});

test("the same ask again after its pass could not be queued starts a new Run, not the failed one", async () => {
  const w = await setup();
  w.k.tx.run("DELETE FROM cn_sync_running");
  const failing: ConnectorsCtx = {
    ...w.ctx,
    schedule: async () => {
      throw new Error("the queue is not there");
    },
  };
  const ask = { type: "person", idempotencyKey: "retry-key" } as never;
  await assert.rejects(w.k.hs["connectors.sync_now"](failing, ask));
  const failed = finishes(w.calls).at(-1);
  assert.equal(failed.status, "failed");
  const again = await w.k.hs["connectors.sync_now"](w.ctx, ask);
  assert.notEqual(again.runId, failed.runId, "a Run that has failed is finished: the retry is a new Run");
  const ran = await w.k.hs["connectors.sync_run"](w.ctx, { runId: again.runId });
  assert.equal(ran.ok, true, "and it runs");
  // asking again with the same key now is the same ask: the Run is the one just made
  const same = await w.k.hs["connectors.sync_now"](w.ctx, ask);
  assert.equal(same.runId, again.runId);
});

test("a Run that has finished is not run again: a second delivery of its job is refused, and a failed queue leaves no request behind", async () => {
  const w = await setup();
  const first = await w.k.hs["connectors.sync_run"](w.ctx, { runId: "run_2" });
  assert.equal(first.ok, true);
  const before = w.passes.length;
  await assert.rejects(
    w.k.hs["connectors.sync_run"](w.ctx, { runId: "run_2" }),
    (e: any) => e.error?.code === "validation.not_found" && /already finished/.test(e.error?.message),
  );
  assert.equal(w.passes.length, before, "no second pass");
  // the queue refuses: the Run ends failed, and a job queued just before has no request to run
  const failing: ConnectorsCtx = {
    ...w.ctx,
    schedule: async () => {
      throw new Error("the queue is not there");
    },
  };
  await assert.rejects(w.k.hs["connectors.sync_now"](failing, { type: "person", idempotencyKey: "late-1" } as never));
  const failedRun = finishes(w.calls).at(-1).runId;
  await assert.rejects(
    w.k.hs["connectors.sync_run"](w.ctx, { runId: failedRun }),
    (e: any) => e.error?.code === "validation.not_found",
  );
  assert.equal(w.passes.length, before, "the late job ran nothing");
});

test("the keys kept for a failed queue are dropped when a day old, and an ask without a key writes none", async () => {
  const w = await setup();
  const failing: ConnectorsCtx = {
    ...w.ctx,
    schedule: async () => {
      throw new Error("the queue is not there");
    },
  };
  await assert.rejects(w.k.hs["connectors.sync_now"](failing, { type: "person", idempotencyKey: "old-key" } as never));
  assert.equal(w.k.tx.all("SELECT * FROM cn_sync_failed_keys WHERE key = 'old-key'").length, 1);
  w.k.clock.t += 25 * 60 * 60_000;
  w.k.tx.run("DELETE FROM cn_sync_running");
  await assert.rejects(w.k.hs["connectors.sync_now"](failing, { type: "person", idempotencyKey: "new-key" } as never));
  const keys = w.k.tx.all<{ key: string }>("SELECT key FROM cn_sync_failed_keys").map((r) => r.key);
  assert.deepEqual(keys, ["new-key"], "the day-old one is gone");
  w.k.tx.run("DELETE FROM cn_sync_running");
  await assert.rejects(w.k.hs["connectors.sync_now"](failing, { type: "person" } as never));
  assert.ok(
    !w.k.tx.all<{ key: string }>("SELECT key FROM cn_sync_failed_keys").some((r) => r.key === ""),
    "no empty key",
  );
});
