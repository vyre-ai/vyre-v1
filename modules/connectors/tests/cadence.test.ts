// The periodic driver for synced types (spec 2.10), on a fake clock: due types get a pass, types with a poll coming do not, a failing app is asked less and less often, a pass that is running is not
// started twice, and a paused type or a broken connection is left alone. Real connectors handlers; only the app (the engine) and the clock are fakes.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { world } from "../fixtures/crm-world.ts";
import { NOW } from "../fixtures/kit.ts";
import { ledgerSpec } from "../fixtures/crm.ts";
import type { RunReport, SyncEngine } from "../handlers/sync.ts";
import type { ConnectorsCtx } from "../projections.ts";
import {
  MAX_STARTS_PER_TICK,
  dueSyncs,
  clearRunning,
  markRunning,
  noteResult,
  runCadence,
  RUN_STALE_MS,
} from "../handlers/cadence.ts";

const SOURCES_SQL = readFileSync(new URL("../../sources/migrations/0001_sources.sql", import.meta.url), "utf8");
const MIN = 60_000;

async function setup() {
  const w = world();
  w.k.tx.exec(SOURCES_SQL);
  const state: { fail?: string; unknown?: boolean } = {};
  const passes: { type: string; at: number }[] = [];
  w.k.deps.engine = {
    run: async (_c, b, o): Promise<RunReport> => {
      passes.push({ type: b.type, at: w.k.clock.t });
      if (state.unknown)
        throw { error: { code: "permission.not_found", message: "There is no connector called crm ledger that you can see.", details: { thing: "connector" } } };
      if (state.fail) throw { error: { code: "provider.unavailable", message: state.fail } };
      w.k.tx.run(
        "INSERT INTO sy_state (sync_type, last_run_at) VALUES (?, ?) ON CONFLICT(sync_type) DO UPDATE SET last_run_at = excluded.last_run_at",
        b.syncTypeId,
        w.k.clock.t,
      );
      return { summary: "ok", pulled: 1, pushed: 0, skipped: 0, conflicts: 0, dryRun: o.mode === "dry_run" };
    },
  } as unknown as SyncEngine;
  const scheduled: { at: number | string; cap: string; input: any }[] = [];
  const ctx: ConnectorsCtx = {
    ...w.ctx,
    schedule: async (at, cap, input) => {
      scheduled.push({ at, cap, input });
      return `sch_${scheduled.length}`;
    },
  };
  await w.k.hs["sync_specs.apply"](ctx, { spec: ledgerSpec(), idempotencyKey: "c1" });
  // the same pace for both types (120 s in use, 900 s idle, 3600 s dormant), so the arithmetic below does not depend on the spec's own choice for each
  for (const type of ["person", "org"])
    await w.k.hs["sync_types.update"](ctx, { type, polling: { activeSec: 120, idleSec: 900, dormantSec: 3600 } });
  // the first pulls the apply asked for finish, which plans the first polls
  for (const r of w.k.tx.all<{ run_id: string }>("SELECT run_id FROM cn_sync_requests ORDER BY at, rowid"))
    await w.k.hs["connectors.sync_run"](ctx, { runId: r.run_id });
  const asked: any[] = [];
  const tick = async () =>
    runCadence({
      tx: w.k.tx,
      now: () => w.k.clock.t,
      call: async (cap, input) => {
        asked.push(input);
        return w.k.hs["connectors.sync_now"](ctx, input as never);
      },
    });
  const finish = async (runId: string) => w.k.hs["connectors.sync_run"](ctx, { runId });
  const connectionOf = (type: string): string =>
    w.k.tx.get<{ connection_id: string }>("SELECT connection_id FROM cn_synced_types WHERE type = ?", type)!
      .connection_id;
  return { ...w, ctx, state, passes, scheduled, asked, tick, finish, connectionOf };
}
const dropChains = (w: Awaited<ReturnType<typeof setup>>): void => {
  w.k.tx.run("DELETE FROM cn_sync_poll");
};

test("a type whose poll is still coming is left alone; one whose poll was lost is started once it is due", async () => {
  const w = await setup();
  assert.equal(w.k.tx.all("SELECT * FROM cn_sync_poll").length, 2, "the first pulls planned a poll each");
  w.k.clock.t = NOW + 14 * MIN;
  assert.deepEqual(await w.tick(), [], "not due: the chain is alive and the interval has not passed");
  w.k.clock.t = NOW + 16 * MIN;
  assert.deepEqual(await w.tick(), [], "the poll is late by under its grace: the chain still counts as alive");
  w.k.clock.t = NOW + 21 * MIN;
  const started = await w.tick();
  assert.equal(started.length, 1, "the poll never came: one pass is started");
  assert.equal(w.asked[0].mode, "incremental");
  assert.match(w.asked[0].idempotencyKey, /^cadence:/);
  const stillDue = dueSyncs({ tx: w.k.tx, now: () => w.k.clock.t }).map((d) => d.type);
  assert.deepEqual(stillDue, [], "types on the same connection wait their turn: the connection has a pass on its way");
  // once that pass ends and plans its poll, the next tick starts the other type's pass
  const run = w.k.tx.get<{ run_id: string }>(
    "SELECT run_id FROM cn_sync_requests ORDER BY at DESC, rowid DESC",
  )!.run_id;
  await w.finish(run);
  assert.equal((await w.tick()).length, 1, "the other type goes on the next tick");
});

test("a pass that is running on a connection is never started twice; a pass that died stops blocking after a while", async () => {
  const w = await setup();
  dropChains(w);
  w.k.clock.t = NOW + 20 * MIN;
  const first = await w.tick();
  assert.equal(first.length, 1);
  const passesBefore = w.asked.length;
  w.k.clock.t += 5 * MIN;
  assert.deepEqual(await w.tick(), [], "the pass has not ended: nothing else starts on its connection");
  assert.equal(w.asked.length, passesBefore);
  // it ends: the mark clears
  const run = w.k.tx.get<{ run_id: string }>(
    "SELECT run_id FROM cn_sync_requests ORDER BY at DESC, rowid DESC",
  )!.run_id;
  await w.finish(run);
  assert.equal(w.k.tx.all("SELECT * FROM cn_sync_running").length, 0, "the finished pass cleared its mark");
  // a pass that never ends (its job was lost): after the stale time the connection is free again
  dropChains(w);
  w.k.clock.t += 20 * MIN;
  const again = await w.tick();
  assert.equal(again.length, 1);
  w.k.clock.t += RUN_STALE_MS - MIN;
  assert.deepEqual(await w.tick(), [], "still inside the stale time");
  w.k.clock.t += 2 * MIN;
  assert.equal((await w.tick()).length, 1, "the dead pass no longer blocks");
});

test("a failing app is asked less and less often, up to once an hour, and a success starts it again at the normal pace", async () => {
  const w = await setup();
  dropChains(w);
  w.state.fail = "The app answered 503.";
  // only the person type: the other is paused so the connection's turn is not shared
  await w.k.hs["sync_types.pause"](w.ctx, { type: "org" });
  w.k.clock.t = NOW + 20 * MIN;
  const gaps: number[] = [];
  let last = w.k.clock.t;
  for (let i = 0; i < 5; i++) {
    const started = await w.tick();
    assert.equal(started.length, 1, `attempt ${i + 1} starts`);
    const run = w.k.tx.get<{ run_id: string }>(
      "SELECT run_id FROM cn_sync_requests ORDER BY at DESC, rowid DESC",
    )!.run_id;
    const out = await w.finish(run);
    assert.equal(out.ok, false);
    const next = w.k.tx.get<{ next_at: number }>(
      "SELECT next_at FROM cn_sync_guard WHERE sync_type_id = (SELECT sync_type_id FROM cn_synced_types WHERE type = 'person')",
    )!.next_at;
    gaps.push((next - w.k.clock.t) / MIN);
    // the failed pass leaves its own next poll at the same time (a first pull is not left for the driver to find); the driver is tested alone here, so that chain is dropped
    assert.equal(
      w.k.tx.get<{ at: number }>(
        "SELECT at FROM cn_sync_poll WHERE sync_type_id = (SELECT sync_type_id FROM cn_synced_types WHERE type = 'person')",
      )?.at,
      next,
      "a failed pass schedules its retry",
    );
    dropChains(w);
    // one minute before it may try again nothing starts; at the time it does
    w.k.clock.t = next - MIN;
    assert.deepEqual(await w.tick(), [], "waiting out the backoff");
    w.k.clock.t = next;
    last = next;
  }
  assert.deepEqual(gaps, [15, 30, 60, 60, 60], "15 minutes, doubling, never past an hour");
  // the app is back: the pass works, the count clears and the chain is planned again
  w.state.fail = undefined;
  const started = await w.tick();
  assert.equal(started.length, 1);
  await w.finish(
    w.k.tx.get<{ run_id: string }>("SELECT run_id FROM cn_sync_requests ORDER BY at DESC, rowid DESC")!.run_id,
  );
  assert.equal(
    w.k.tx.get<{ failures: number }>(
      "SELECT failures FROM cn_sync_guard WHERE sync_type_id = (SELECT sync_type_id FROM cn_synced_types WHERE type = 'person')",
    )!.failures,
    0,
  );
  assert.ok(
    w.k.tx.get(
      "SELECT 1 AS x FROM cn_sync_poll WHERE sync_type_id = (SELECT sync_type_id FROM cn_synced_types WHERE type = 'person')",
    ),
    "the poll chain is back",
  );
  assert.ok(last > 0);
});

test("a failing poll in the chain waits out the same backoff", async () => {
  const w = await setup();
  w.state.fail = "The app answered 503.";
  w.k.clock.t = NOW + 16 * MIN;
  const before = w.passes.length;
  await w.k.hs["connectors.sync_poll"](w.ctx, { type: "person" });
  assert.equal(w.passes.length, before + 1);
  const poll = w.k.tx.get<{ at: number }>(
    "SELECT at FROM cn_sync_poll WHERE sync_type_id = (SELECT sync_type_id FROM cn_synced_types WHERE type = 'person')",
  )!.at;
  assert.equal(poll - w.k.clock.t, 15 * MIN, "first failure: the next poll is one idle interval away");
  w.k.clock.t = poll;
  await w.k.hs["connectors.sync_poll"](w.ctx, { type: "person" });
  const next = w.k.tx.get<{ at: number }>(
    "SELECT at FROM cn_sync_poll WHERE sync_type_id = (SELECT sync_type_id FROM cn_synced_types WHERE type = 'person')",
  )!.at;
  assert.equal(next - w.k.clock.t, 30 * MIN, "second failure in a row: twice as long");
});

test("a first pull that never worked is tried again within seconds, not after the idle hour; after a few tries it settles to the normal backoff", async () => {
  const w = await setup();
  dropChains(w);
  w.state.fail = "The app answered 503.";
  // as after an apply whose first read failed: nothing was ever pulled
  w.k.tx.run("DELETE FROM sy_state");
  w.k.tx.run("DELETE FROM cn_sync_guard");
  const gaps: number[] = [];
  for (let i = 0; i < 8; i++) {
    w.k.clock.t += 2 * 60 * MIN;
    await w.k.hs["connectors.sync_poll"](w.ctx, { type: "org" });
    const at = w.k.tx.get<{ at: number }>(
      "SELECT at FROM cn_sync_poll WHERE sync_type_id = (SELECT sync_type_id FROM cn_synced_types WHERE type = 'org')",
    )!.at;
    gaps.push((at - w.k.clock.t) / 1000);
    dropChains(w);
  }
  assert.deepEqual(gaps.slice(0, 6), [30, 60, 120, 240, 480, 600], "soon, doubling, to ten minutes");
  assert.deepEqual(gaps.slice(6), [3600, 3600], "an app that stays down is then asked as rarely as any other");
});

test("a first pull that runs before the new connection is known is run again in two seconds, not counted as a failure; after a minute it fails like any other", async () => {
  const w = await setup();
  dropChains(w);
  w.k.tx.run("DELETE FROM cn_sync_guard");
  w.state.unknown = true;
  await w.k.hs["connectors.sync_now"](w.ctx, { type: "org", idempotencyKey: "early" } as never);
  const run = w.k.tx.get<{ run_id: string }>("SELECT run_id FROM cn_sync_requests ORDER BY rowid DESC")!.run_id;
  w.scheduled.length = 0;
  await w.finish(run);
  assert.deepEqual(w.scheduled, [{ at: w.k.clock.t + 2000, cap: "connectors.sync_run", input: { runId: run } }]);
  assert.equal(w.k.tx.all("SELECT * FROM cn_sync_guard WHERE failures > 0").length, 0, "not a failure");
  assert.equal(w.k.tx.all("SELECT * FROM cn_sync_requests WHERE run_id = ?", run).length, 1, "the same run goes on");
  // known by the next try: the list is read
  w.state.unknown = false;
  w.k.clock.t += 2000;
  assert.equal((await w.finish(run)).ok, true);
  assert.equal(w.k.tx.all("SELECT * FROM cn_sync_requests WHERE run_id = ?", run).length, 0);
  // still unknown after a minute: it is not tried for ever
  w.state.unknown = true;
  await w.k.hs["connectors.sync_now"](w.ctx, { type: "org", idempotencyKey: "gone" } as never);
  const late = w.k.tx.get<{ run_id: string }>("SELECT run_id FROM cn_sync_requests ORDER BY rowid DESC")!.run_id;
  w.k.clock.t += 61_000;
  assert.equal((await w.finish(late)).ok, false);
});

test("nothing starts for a paused type or a paused, pending or broken connection", async () => {
  const w = await setup();
  dropChains(w);
  w.k.clock.t = NOW + 30 * MIN;
  await w.k.hs["sync_types.pause"](w.ctx, { type: "person" });
  await w.k.hs["sync_types.pause"](w.ctx, { type: "org" });
  dropChains(w);
  assert.deepEqual(await w.tick(), [], "both types paused");
  await w.k.hs["sync_types.resume"](w.ctx, { type: "person" });
  await w.k.hs["sync_types.resume"](w.ctx, { type: "org" });
  dropChains(w);
  for (const state of ["paused", "pending", "needs_reconnect"]) {
    w.k.tx.run("UPDATE cn_connections SET state = ? WHERE connection_id = ?", state, w.connectionOf("person"));
    assert.deepEqual(await w.tick(), [], `connection ${state}`);
  }
  w.k.tx.run("DELETE FROM cn_connections WHERE connection_id = ?", w.connectionOf("person"));
  assert.deepEqual(await w.tick(), [], "connection gone");
  assert.equal(w.asked.length, 0);
});

test("a pass the cadence starts is scheduled to run as the person who set the sync up, never as the server", async () => {
  const w = await setup();
  w.k.tx.run("UPDATE cn_sync_specs SET applied_by = 'usr_dana'");
  dropChains(w);
  w.k.clock.t = NOW + 20 * MIN;
  const jobs: { cap: string; input: any; as: string | undefined }[] = [];
  const started = await runCadence({
    tx: w.k.tx,
    now: () => w.k.clock.t,
    call: async () => {
      throw new Error("the server ran the pass as itself");
    },
    schedule: async (_at, cap, input, opts) => {
      jobs.push({ cap, input, as: opts?.as });
      return "sch_1";
    },
  });
  assert.equal(started.length, 1);
  assert.deepEqual(
    jobs.map((j) => [j.cap, j.as]),
    [["connectors.sync_now", "usr_dana"]],
  );
  assert.equal(jobs[0]!.input.syncTypeId, started[0]!.syncTypeId);
});

test("when the person who set the sync up can no longer run it, the type says so in plain words once and stops being tried every tick", async () => {
  const w = await setup();
  w.k.tx.run("UPDATE cn_sync_specs SET applied_by = 'usr_dana'");
  dropChains(w);
  w.k.clock.t = NOW + 20 * MIN;
  const tried: string[] = [];
  const deps = {
    tx: w.k.tx,
    now: () => w.k.clock.t,
    call: async () => undefined,
    schedule: async (_at: number | string, _cap: string, input: unknown) => {
      tried.push((input as { syncTypeId: string }).syncTypeId);
      throw {
        error: { message: "Syncing is paused: Dana set this up and can no longer run it. An admin can take it over." },
      };
    },
  };
  assert.deepEqual(await runCadence(deps), []);
  assert.equal(tried.length, 1);
  const said = w.k.tx.all<{ summary: string }>("SELECT summary FROM sy_log WHERE kind = 'error'");
  assert.match(
    said[0]!.summary,
    /^Syncing is paused: Dana set this up and can no longer run it\. An admin can take it over\./,
  );
  assert.equal(w.k.tx.all("SELECT * FROM cn_sync_running").length, 0, "nothing is left marked as running");
  for (let i = 0; i < 5; i++) {
    w.k.clock.t += 30_000;
    await runCadence(deps);
  }
  assert.equal(
    tried.length,
    new Set(tried).size,
    "each type backs off like any failing type: not asked again every 30 seconds",
  );
});

test("a type nobody can be named for (the spec was applied by the server itself) is not run as the server", async () => {
  const w = await setup();
  w.k.tx.run("UPDATE cn_sync_specs SET applied_by = 'svc_host'");
  w.k.tx.run("UPDATE cn_synced_types SET created_by = NULL");
  dropChains(w);
  w.k.clock.t = NOW + 20 * MIN;
  let scheduled = 0;
  await runCadence({
    tx: w.k.tx,
    now: () => w.k.clock.t,
    call: async () => {
      throw new Error("ran as the server");
    },
    schedule: async () => {
      scheduled++;
      return "x";
    },
  });
  assert.equal(scheduled, 0);
  assert.match(
    w.k.tx.all<{ summary: string }>("SELECT summary FROM sy_log WHERE kind = 'error'")[0]!.summary,
    /^Syncing is paused/,
  );
});

test("seven types due on seven connections: the driver starts a few a tick and the rest on the next ticks, none lost", async () => {
  const w = await setup();
  dropChains(w);
  for (let i = 1; i <= 5; i++) {
    w.k.tx.exec(
      `CREATE TEMP TABLE t1 AS SELECT * FROM cn_connections LIMIT 1; UPDATE t1 SET connection_id = 'con_x${i}'; INSERT INTO cn_connections SELECT * FROM t1; DROP TABLE t1;
       CREATE TEMP TABLE t2 AS SELECT * FROM cn_synced_types WHERE type = 'org'; UPDATE t2 SET sync_type_id = 'syt_x${i}', type = 'org_x${i}', connection_id = 'con_x${i}'; INSERT INTO cn_synced_types SELECT * FROM t2; DROP TABLE t2;`,
    );
  }
  w.k.clock.t = NOW + 40 * MIN;
  const seen = new Set<string>();
  let ticks = 0;
  for (; ticks < 10; ticks++) {
    const due = dueSyncs({ tx: w.k.tx, now: () => w.k.clock.t });
    if (!due.length) break;
    assert.ok(due.length <= MAX_STARTS_PER_TICK, `a tick starts at most ${MAX_STARTS_PER_TICK} (${due.length})`);
    for (const d of due) {
      seen.add(d.syncTypeId);
      markRunning(w.k.tx, d.connectionId, w.k.clock.t);
      clearRunning(w.k.tx, d.connectionId); // its pass is over
      noteResult(w.k.tx, d.syncTypeId, { activeSec: 120, idleSec: 900, dormantSec: 3600 }, true, w.k.clock.t);
    }
  }
  assert.equal(seen.size, 7, "every type got its pass");
  assert.ok(ticks >= 4, `spread over ${ticks} ticks`);
});

test("when more types are due than a tick may start, the one synced longest ago goes first and every type is reached", async () => {
  const w = await setup();
  dropChains(w);
  for (let i = 1; i <= 5; i++) {
    w.k.tx.exec(
      `CREATE TEMP TABLE t1 AS SELECT * FROM cn_connections LIMIT 1; UPDATE t1 SET connection_id = 'con_s${i}'; INSERT INTO cn_connections SELECT * FROM t1; DROP TABLE t1;
       CREATE TEMP TABLE t2 AS SELECT * FROM cn_synced_types WHERE type = 'org'; UPDATE t2 SET sync_type_id = 'syt_s${i}', type = 'org_s${i}', connection_id = 'con_s${i}'; INSERT INTO cn_synced_types SELECT * FROM t2; DROP TABLE t2;`,
    );
  }
  w.k.tx.run("UPDATE cn_synced_types SET paused = 1 WHERE type IN ('person', 'org')");
  // the newest-made types were last synced longest ago (s5 first); the oldest-made were synced a moment ago
  for (let i = 1; i <= 5; i++)
    w.k.tx.run(
      "INSERT INTO cn_sync_guard (sync_type_id, failures, last_at, next_at) VALUES (?, 0, ?, 0) ON CONFLICT(sync_type_id) DO UPDATE SET last_at = excluded.last_at",
      `syt_s${i}`,
      NOW + (10 - i) * MIN,
    );
  w.k.clock.t = NOW + 60 * MIN;
  const order: string[] = [];
  for (let tick = 0; tick < 10; tick++) {
    const due = dueSyncs({ tx: w.k.tx, now: () => w.k.clock.t }).filter((d) => d.syncTypeId.startsWith("syt_s"));
    if (!due.length) break;
    if (tick === 0)
      assert.deepEqual(
        due.map((d) => d.syncTypeId),
        ["syt_s5", "syt_s4"],
        "the two synced longest ago start first",
      );
    for (const d of due) {
      order.push(d.syncTypeId);
      noteResult(w.k.tx, d.syncTypeId, { activeSec: 120, idleSec: 900, dormantSec: 3600 }, true, w.k.clock.t);
    }
  }
  assert.equal(new Set(order).size, 5, `every type was reached: ${order.join(", ")}`);
});

test("under cap pressure a type with a change waiting to go out starts before every idle type, however long they have been idle", async () => {
  const w = await setup();
  dropChains(w);
  for (let i = 1; i <= 5; i++) {
    w.k.tx.exec(
      `CREATE TEMP TABLE t1 AS SELECT * FROM cn_connections LIMIT 1; UPDATE t1 SET connection_id = 'con_o${i}'; INSERT INTO cn_connections SELECT * FROM t1; DROP TABLE t1;
       CREATE TEMP TABLE t2 AS SELECT * FROM cn_synced_types WHERE type = 'org'; UPDATE t2 SET sync_type_id = 'syt_o${i}', type = 'org_o${i}', connection_id = 'con_o${i}'; INSERT INTO cn_synced_types SELECT * FROM t2; DROP TABLE t2;`,
    );
  }
  w.k.tx.run("UPDATE cn_synced_types SET paused = 1 WHERE type IN ('person', 'org')");
  // o1 was synced a moment ago; o5 is the stalest. o1 has a person's change waiting to go out.
  for (let i = 1; i <= 5; i++)
    w.k.tx.run(
      "INSERT INTO cn_sync_guard (sync_type_id, failures, last_at, next_at) VALUES (?, 0, ?, 0) ON CONFLICT(sync_type_id) DO UPDATE SET last_at = excluded.last_at",
      `syt_o${i}`,
      NOW + (10 - i) * MIN,
    );
  w.k.tx.run(
    "INSERT INTO sy_outbox (outbox_id, sync_type, local_id, remote_id, op, fields, values_json, idem_key, status, attempts, error, created_at) VALUES ('out_1', 'syt_o1', 'rec_1', 'r1', 'update', '[\"name\"]', '{}', 'k1', 'pending', 0, NULL, ?)",
    NOW,
  );
  w.k.clock.t = NOW + 60 * MIN;
  const first = dueSyncs({ tx: w.k.tx, now: () => w.k.clock.t })
    .map((d) => d.syncTypeId)
    .filter((id) => id.startsWith("syt_o"));
  assert.deepEqual(first, ["syt_o1", "syt_o5"], "the type with a waiting change first, then the stalest idle one");
});

test("types whose pushes are out of tries wait for a person and owe the driver nothing; types with pushes still to try take one start slot a tick, and every idle type is reached", async () => {
  const w = await setup();
  dropChains(w);
  for (let i = 1; i <= 7; i++) {
    w.k.tx.exec(
      `CREATE TEMP TABLE t1 AS SELECT * FROM cn_connections LIMIT 1; UPDATE t1 SET connection_id = 'con_f${i}'; INSERT INTO cn_connections SELECT * FROM t1; DROP TABLE t1;
       CREATE TEMP TABLE t2 AS SELECT * FROM cn_synced_types WHERE type = 'org'; UPDATE t2 SET sync_type_id = 'syt_f${i}', type = 'org_f${i}', connection_id = 'con_f${i}'; INSERT INTO cn_synced_types SELECT * FROM t2; DROP TABLE t2;`,
    );
    w.k.tx.run(
      "INSERT INTO cn_sync_guard (sync_type_id, failures, last_at, next_at) VALUES (?, 0, ?, 0) ON CONFLICT(sync_type_id) DO UPDATE SET last_at = excluded.last_at",
      `syt_f${i}`,
      NOW + (10 - i) * MIN,
    );
  }
  w.k.tx.run("UPDATE cn_synced_types SET paused = 1 WHERE type IN ('person', 'org')");
  // f1 and f2: a push that is out of tries (failed: waits for a person). f3 and f4: a push still to try (pending).
  const outbox = (id: string, type: string, status: string): void => {
    w.k.tx.run(
      "INSERT INTO sy_outbox (outbox_id, sync_type, local_id, remote_id, op, fields, values_json, idem_key, status, attempts, error, created_at) VALUES (?, ?, 'rec_1', 'r1', 'update', '[\"name\"]', '{}', ?, ?, 3, NULL, ?)",
      id,
      type,
      `k_${id}`,
      status,
      NOW,
    );
  };
  outbox("o1", "syt_f1", "failed");
  outbox("o2", "syt_f2", "failed");
  outbox("o3", "syt_f3", "pending");
  outbox("o4", "syt_f4", "pending");
  w.k.clock.t = NOW + 60 * MIN;
  const reached = new Set<string>();
  let ticks = 0;
  for (; ticks < 8; ticks++) {
    const due = dueSyncs({ tx: w.k.tx, now: () => w.k.clock.t }).filter((d) => d.syncTypeId.startsWith("syt_f"));
    if (!due.length) break;
    assert.ok(due.length <= MAX_STARTS_PER_TICK);
    assert.ok(
      due.filter((d) => d.syncTypeId === "syt_f3" || d.syncTypeId === "syt_f4").length <= 1,
      "types with pushes still to try take at most one slot",
    );
    for (const d of due) {
      reached.add(d.syncTypeId);
      noteResult(w.k.tx, d.syncTypeId, { activeSec: 120, idleSec: 900, dormantSec: 3600 }, true, w.k.clock.t);
    }
  }
  assert.equal(reached.size, 7, `every type was reached, idle ones included: ${[...reached].join(", ")}`);
  assert.ok(ticks <= 5, `within a few ticks (${ticks})`);
});
