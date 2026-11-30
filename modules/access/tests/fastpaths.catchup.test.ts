// The warm writer store caught up with what the sync and the grant handlers did since it was kept (29 Nov: the folder sweep read all 38,000 resources again for 21 of its 40 calls). Helpers: fastpaths.kit.ts.
import test from "node:test";
import type { HostDb } from "../../../host/src/daemon/sqlite.ts";
import assert from "node:assert/strict";
import { primeStore, storeLoads } from "../projections.ts";
import type { LogEvent } from "../consumers.ts";
import {
  SPACE,
  sync,
  ev,
  res,
  ctxOf,
  fresh,
  seed,
  follows,
  listed,
  mine,
  grants,
  grantsOf,
  holds,
  shareTo,
  unshareFrom,
  reads,
} from "./fastpaths.kit.ts";

test("control: resources the sync registered between two folder-follows calls are taken into the warm store, which is used without a read of the tables, and the second call and every read see them", async () => {
  const raw = fresh("catch");
  seed(raw);
  await listed(raw, "usr_mia");
  await follows(raw, "fld_a");
  const read = reads();
  const caught = storeLoads.caughtUp;
  sync(ctxOf(raw), { events: [res("fld_d", "folder", SPACE), res("fld_e", "folder", SPACE)] });
  await follows(raw, "fld_b");
  assert.equal(reads(), read, "no read of the tables for the second call");
  assert.equal(storeLoads.caughtUp, caught + 1, "the warm store was brought up to date");
  await follows(raw, "fld_d"); // the folder registered between the calls is known to the writer: it can follow
  assert.equal(
    Number((raw.all("SELECT COUNT(*) AS n FROM access_resources WHERE id IN ('fld_d','fld_e')")[0] as { n: number }).n),
    2,
    "the rows the sync wrote are still there after the writer's own writes",
  );
  assert.ok((await listed(raw, "usr_owner")).includes("fld_d") && (await listed(raw, "usr_owner")).includes("fld_e"));
  assert.ok((await listed(raw, "usr_mia")).includes("fld_1"), "and what the group had, it has");
});

test("a share (a grant written by a handler and taken into the kept store) between two calls is taken into the warm store too: no read of the tables, and the share is neither lost nor written over", async () => {
  const raw = fresh("catch-share");
  seed(raw);
  await listed(raw, "usr_mia");
  await follows(raw, "fld_a");
  await shareTo(raw, "fld_c", "usr_noor");
  sync(ctxOf(raw), { events: [res("fld_d", "folder", SPACE)] });
  const read = reads();
  const caught = storeLoads.caughtUp;
  await follows(raw, "fld_b");
  assert.equal(reads(), read, "no read of the tables");
  assert.equal(storeLoads.caughtUp, caught + 1);
  assert.ok(mine(raw, "usr_noor", "fld_c") > 0, "noor still has the folder shared with her");
  assert.deepEqual(await listed(raw, "usr_noor"), ["fld_c"]);
  await follows(raw, "fld_d");
  assert.equal(grantsOf(raw, "fld_c", "usr_noor"), 1, "the grant is in the tables once");
  assert.ok(holds(raw, "fld_c", "usr_noor"), "and the warm store holds it, as a decision made on it must");
});

test("an unshare between two calls is taken into the warm store: the grant that was taken away is not written back, and no read of the tables was needed", async () => {
  const raw = fresh("catch-unshare");
  seed(raw);
  await listed(raw, "usr_mia");
  await shareTo(raw, "fld_c", "usr_noor");
  await follows(raw, "fld_a");
  await unshareFrom(raw, "fld_c", "usr_noor");
  const read = reads();
  const caught = storeLoads.caughtUp;
  await follows(raw, "fld_b");
  assert.equal(storeLoads.caughtUp, caught + 1, "caught up");
  assert.equal(reads(), read);
  assert.equal(grantsOf(raw, "fld_c", "usr_noor"), 0, "still taken away");
  assert.equal(mine(raw, "usr_noor", "fld_c"), 0, "and noor has no cached row for it");
  assert.deepEqual(await listed(raw, "usr_noor"), []);
  assert.ok(!holds(raw, "fld_c", "usr_noor"), "and the warm store no longer holds it");
});

test("a revoke or a role folded by the sync, a member removed, and plain SQL between two calls each make the next call read the tables again, never catch up", async () => {
  const cases: [string, (r: HostDb) => void][] = [
    [
      "rev",
      (r) =>
        void sync(ctxOf(r), {
          events: [ev("grant.revoked", { grantId: "gr_grp", resource: { type: "folder", id: "fld_1" } })],
        }),
    ],
    [
      "role",
      (r) => void sync(ctxOf(r), { events: [ev("principal.role_set", { holder: "usr_noor", role: "rol_guest" })] }),
    ],
    ["gone", (r) => void sync(ctxOf(r), { events: [ev("member.removed", { personId: "usr_mia" })] })],
    ["sql", (r) => void r.run("UPDATE access_resources SET label = label WHERE id = ?", "fld_b")],
    [
      "both",
      (r) =>
        void sync(ctxOf(r), {
          events: [
            res("fld_d", "folder", SPACE),
            ev("grant.revoked", { grantId: "gr_grp", resource: { type: "folder", id: "fld_1" } }),
          ],
        }),
    ],
  ];
  for (const [tag, change] of cases) {
    const raw = fresh(`catch-${tag}`);
    seed(raw);
    await listed(raw, "usr_mia");
    await follows(raw, "fld_a");
    const caught = storeLoads.caughtUp;
    const read = reads();
    change(raw);
    await follows(raw, "fld_b");
    assert.equal(storeLoads.caughtUp, caught, `${tag}: not caught up`);
    assert.ok(reads() > read, `${tag}: read again`);
  }
});

test("more registrations than the log keeps between two calls: the tables are read again", async () => {
  const raw = fresh("catch-overflow");
  seed(raw);
  await listed(raw, "usr_mia");
  await follows(raw, "fld_a");
  const many: LogEvent[] = [];
  for (let i = 0; i < 5000; i++) many.push(res(`rec_y${i}`, "record", "contact", 0, "usr_owner"));
  sync(ctxOf(raw), { events: many });
  const caught = storeLoads.caughtUp;
  const read = reads();
  await follows(raw, "fld_b");
  assert.equal(storeLoads.caughtUp, caught);
  assert.ok(reads() > read);
});

test("a revoke written with plain SQL and then read by the sync (a new kept store, at the counter the tables stand at) is not caught up from: the next call reads the tables, and does not write the grant back", async () => {
  const raw = fresh("catch-replaced");
  seed(raw);
  await listed(raw, "usr_mia");
  await follows(raw, "fld_a");
  raw.run("DELETE FROM access_grants WHERE id = ?", "gr_grp");
  // more rows than the old kept store has seen changes, so the new kept store'"'"'s map version is past the version the warm store noted: only the identity of the store tells them apart
  for (let i = 0; i < 40; i++)
    raw.run(
      "INSERT INTO access_resources (id,type,parent_id,label,owner_id,holds) VALUES (?,?,?,?,?,?)",
      `rec_z${i}`,
      "record",
      "contact",
      0,
      "usr_owner",
      0,
    );
  sync(ctxOf(raw), { events: [] }); // the kept store is read again from the tables: new store, counter in step
  sync(ctxOf(raw), { events: Array.from({ length: 12 }, (_, i) => res(`fld_n${i}`, "folder", SPACE)) }); // the new kept store's map version passes the one the warm store noted
  const caught = storeLoads.caughtUp;
  await follows(raw, "fld_b");
  assert.equal(
    storeLoads.caughtUp,
    caught,
    "not caught up: the kept store is not the one the warm store was kept beside",
  );
  assert.equal(grants(raw, "gr_grp"), 0, "the revoked grant was not written back");
  assert.ok(!(await listed(raw, "usr_mia")).includes("fld_1"));
});

test("a writer that asks for its store with no settle first (so the sync has not read the tables since a plain SQL write) is not caught up: the stamp of the kept store is looked at itself", async () => {
  const raw = fresh("catch-nosettle");
  seed(raw);
  await listed(raw, "usr_mia");
  await follows(raw, "fld_a");
  raw.run("DELETE FROM access_grants WHERE id = ?", "gr_grp");
  const caught = storeLoads.caughtUp;
  const read = reads();
  await primeStore(ctxOf(raw, "svc_host", "service"));
  assert.equal(storeLoads.caughtUp, caught, "the counter moved by a write nobody accounted for: not caught up");
  assert.ok(reads() > read, "the tables are read");
});

test("more grant changes than the kept store remembers between two calls: the tables are read again, never a partial catch-up", async () => {
  const raw = fresh("catch-grantgap");
  seed(raw);
  await listed(raw, "usr_mia");
  await follows(raw, "fld_a");
  for (let i = 0; i < 130; i++) {
    await shareTo(raw, "fld_c", "usr_noor");
    await unshareFrom(raw, "fld_c", "usr_noor");
  }
  await shareTo(raw, "fld_c", "usr_noor");
  const caught = storeLoads.caughtUp;
  const read = reads();
  await follows(raw, "fld_b");
  assert.equal(storeLoads.caughtUp, caught, "not caught up");
  assert.ok(reads() > read, "the tables are read");
  assert.ok(mine(raw, "usr_noor", "fld_c") > 0 && grantsOf(raw, "fld_c", "usr_noor") === 1);
});
