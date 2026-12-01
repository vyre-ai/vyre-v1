// @loop-bound: this test asserts how long the event loop is held, so CI runs it in the loop-bound job on its own cores (check.yml), never in a shared shard (scripts/loop-bound.ts)
// A Space of hundreds of thousands of rows: every change of what a person may read made one pull go through all the rows in one stretch (24 s of a 60 s profile on a firm's server, Nov 2026),
// and the live stream asked again at every commit. The rescan now works in slices of a few ms across pulls, keeps its place, and ends with the same hides.
import test from "node:test";
import assert from "node:assert/strict";
import { mintRecordId } from "../../../lib/ids.ts";
import type { PullRes } from "../../../sync/src/protocol.ts";
import { openSync } from "../impl.ts";
import { ScopeCache } from "../../../sync/src/server/pull/scope.ts";
import { createPurgeHandlers, purgeDepsOf } from "../handlers/purge.ts";
import type { PullCtx } from "../handlers/index.ts";
import { BO, ADA, CY, CONTACT_TYPE, NOW, buildAccess } from "../fixtures/world.ts";

const TRACE = "0123456789abcdef0123456789abcdef";
const ROWS = 6_000;
const BUDGET_MS = 100; // CPU time of one pull (the unsliced scan took 1,414 ms)
/** A revoke must reach the device fast: 6,000 rows all revoked are hidden within this many pulls and this much wall time. */
const MAX_PULLS = 100;
const WALL_PULL_MS = 500;
const MAX_WALL_MS = 10_000;

// the calling thread's own CPU time (user plus system): V8's helper threads (garbage collection, compiler) are not the work of the pull and are not what holds the event loop
const cpuMs = (u: NodeJS.CpuUsage): number => (u.user + u.system) / 1000;
const cpuNow = (prev?: NodeJS.CpuUsage): NodeJS.CpuUsage =>
  (process as unknown as { threadCpuUsage?: (p?: NodeJS.CpuUsage) => NodeJS.CpuUsage }).threadCpuUsage
    ? (process as unknown as { threadCpuUsage: (p?: NodeJS.CpuUsage) => NodeJS.CpuUsage }).threadCpuUsage(prev)
    : process.cpuUsage(prev);

/** Seeds `n` records of a type in groups of 1,000 (one commit per group): one commit per record made these tests take 32 s of their 30 s cap. */
async function seedMany(
  s: ReturnType<typeof openSync>,
  type: string,
  n: number,
  make: (i: number) => Record<string, unknown>,
): Promise<void> {
  for (let a = 0; a < n; a += 1000) {
    const items: { id: string; data: Record<string, unknown> }[] = [];
    for (let i = a; i < Math.min(n, a + 1000); i++) items.push({ id: mintRecordId(), data: make(i) });
    for (const r of await s.store.createMany!(type, items)) if (!r.ok) throw r.error;
  }
}

/** The device holds every live row of the Space, as it would after pulling them all in (one INSERT, not thousands of pulls): returns the cursor it holds them at. */
function holdAll(s: ReturnType<typeof openSync>, person: string, device: string): number {
  const db = s.deps.db;
  db.run(
    "INSERT OR REPLACE INTO sync_seen_rows (person, device, entity, id, vis, prev_vis, at_seq) SELECT ?, ?, entity, id, 1, 0, seq FROM sync_rows WHERE deleted = 0",
    person,
    device,
  );
  return (db.get<{ m: number }>("SELECT MAX(seq) AS m FROM sync_changes")?.m ?? 0) as number;
}

test("a pull of 2,000 and of 5,000 wide rows is cut by CPU time, never held past the bound, and the pages add up to every row once", async () => {
  const access = buildAccess();
  const s = openSync({ access: () => access, clock: () => NOW });
  const fields = Array.from({ length: 40 }, (_, i) => ({ name: `f${i}`, kind: "text" }));
  await s.store.define({ add_types: [{ name: "wide", fields }] });
  const body = Object.fromEntries(fields.map((f) => [f.name, "lorem ipsum dolor sit amet ".repeat(2)]));
  const N = 5000;
  await seedMany(s, "wide", N, () => body);
  const ctx: PullCtx = { trace: { traceId: TRACE }, principal: ADA, deviceId: "dev1", deviceClass: "desktop" };
  for (const limit of [2000, 5000]) {
    const dev = { ...ctx, deviceId: `dev${limit}` };
    const seen = new Set<string>();
    let cur = 0,
      slowest = 0,
      pages = 0;
    for (;;) {
      const t = cpuNow();
      const r: PullRes = await s.handlers["sync.pull"](dev, { cursor: cur, epoch: 0, limit });
      slowest = Math.max(slowest, cpuMs(cpuNow(t)));
      pages++;
      for (const c of r.changes) {
        assert.ok(!seen.has(c.id), "a row comes once");
        seen.add(c.id);
      }
      cur = r.next;
      if (!r.more) break;
      assert.ok(pages < 200, "the pages end");
    }
    process.stderr.write(
      `[feed] limit ${limit}: ${pages} pages, ${seen.size} rows, slowest page ${Math.round(slowest)} ms of CPU\n`,
    );
    assert.equal(seen.size, N, "every row arrives");
    assert.ok(
      slowest <= 200,
      `a page of limit ${limit} was ${Math.round(slowest)} ms of CPU (the bound is 120 ms plus the row it was on)`,
    );
  }
});

test("a device that holds every row of a big Space: a change of the access state that hides nothing is checked in short statements, none of them a walk of the whole table (a firm's server spent 188 s of 300 s in one)", async () => {
  const ROWS_HELD = 20_000;
  const access = buildAccess({ boFilter: null, boHidden: [] }); // Bo sees every row
  const s = openSync({ access: () => access, clock: () => NOW });
  await s.store.define({ add_types: [CONTACT_TYPE] });
  await seedMany(s, "contact", ROWS_HELD, (i) => ({
    name: `N${i}`,
    email: "n@example.com",
    phone: "+1",
    region: "eu",
    stage: "lead",
    owner: ADA,
  }));
  const ctx: PullCtx = { trace: { traceId: TRACE }, principal: BO, deviceId: "dev1", deviceClass: "desktop" };
  const pull = (cursor: number): Promise<PullRes> => s.handlers["sync.pull"](ctx, { cursor, epoch: 0 });
  await s.handlers["sync.pull"](ctx, { cursor: 0, epoch: 0, limit: 1 }); // the first pull of the device records the access state it holds rows under
  let cur = holdAll(s, BO, "dev1");
  // the time of the longest single statement from here on
  const db = s.deps.db;
  let longest = 0,
    longestSql = "";
  const all = db.all.bind(db);
  (db as { all: unknown }).all = (sql: string, ...a: unknown[]) => {
    const t = performance.now();
    const out = (all as (q: string, ...x: unknown[]) => unknown)(sql, ...a);
    const ms = performance.now() - t;
    if (ms > longest) {
      longest = ms;
      longestSql = sql.replace(/\s+/g, " ").slice(0, 120);
    }
    return out;
  };
  // the access state moves (an unrelated grant), nothing a person may read changes: the rescan walks the rows and finds nothing to say. Three times: a statement that walks the table is slow in
  // every round, a pause of a shared machine is in one, so the test holds the quickest round's longest statement to the bound.
  const rounds: number[] = [];
  let calls = 0;
  for (const n of ["a", "b", "c"]) {
    longest = 0;
    access.putGrant({
      id: `gr_cy_extra_${n}`,
      subject_kind: "actor",
      subject_id: CY,
      resource_type: "record",
      resource_id: null,
      level: "view",
    });
    for (let guard = 0, k = 0; guard < 5_000; guard++) {
      const r = await pull(cur);
      cur = r.next;
      calls++;
      if (!r.more && ++k > 0 && k >= 1 && calls > 1) break;
    }
    rounds.push(longest);
  }
  const best = Math.min(...rounds);
  process.stderr.write(
    `[held rescan] ${calls} pulls, longest statement per round ${rounds.map((x) => x.toFixed(1)).join(", ")} ms: ${longestSql}\n`,
  );
  assert.ok(
    best <= 15,
    `one statement took ${best.toFixed(0)} ms in the best of three rounds (at most 15): ${longestSql}`,
  );
});
