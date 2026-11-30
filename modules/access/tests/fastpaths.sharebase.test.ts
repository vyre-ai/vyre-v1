// The kept copy of the resources a share publishes (27-29 Nov: baseOf copied all 38,000 resources on every access.share). Split from fastpaths.stale.test.ts to keep each file under the runner's 30 s cap. Helpers: fastpaths.kit.ts.
import test from "node:test";
import assert from "node:assert/strict";
import type { LogEvent } from "../consumers.ts";
import { shareKept, keptBaseCheck } from "../handlers/share.ts";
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
  shareTo,
  unshareFrom,
} from "./fastpaths.kit.ts";

// ---- the kept copy of the resources a share publishes (27-29 Nov: baseOf copied all 38,000 resources on every access.share) ----
// A grant writer works on a view that shares the sync's sealed resource map. The copy it publishes for the next call to compare against is that map as it stood: when the map has not changed since the
// copy it was brought up from, the copy is kept as it is; when it changed, only the keys its log names are brought up to date; when the log no longer reaches back, it is copied whole. In every case the copy
// must hold exactly the resources of the store (keptBaseCheck), and the next call must act on what changed in between.

test("control: a share after a share keeps the copy of the resources instead of copying them again, and the copy is the store's resources", async () => {
  const raw = fresh("reuse");
  seed(raw);
  await shareTo(raw, "fld_a", "usr_noor");
  const reused = shareKept.baseReused;
  await shareTo(raw, "fld_b", "usr_noor");
  assert.ok(shareKept.baseReused > reused, "the second share reused the copy");
  assert.equal(keptBaseCheck(ctxOf(raw, "usr_owner"))?.same, true, "and it holds exactly the store's resources");
  assert.deepEqual(await listed(raw, "usr_noor"), ["fld_a", "fld_b"]);
});

test("a folder registered and one changed by the sync between two shares are in the copy the next share publishes, and the next share works from them", async () => {
  const raw = fresh("reuse-log");
  seed(raw);
  await shareTo(raw, "fld_a", "usr_noor");
  await shareTo(raw, "fld_b", "usr_noor");
  sync(ctxOf(raw), { events: [res("fld_d", "folder", SPACE), res("fld_c", "folder", "fld_1", 2)] });
  const reused = shareKept.baseReused;
  await shareTo(raw, "fld_d", "usr_noor");
  assert.ok(shareKept.baseReused > reused, "the log path ran");
  assert.equal(
    keptBaseCheck(ctxOf(raw, "usr_owner"))?.same,
    true,
    "the copy holds the registered folder and the moved one",
  );
  assert.deepEqual(await listed(raw, "usr_noor"), ["fld_a", "fld_b", "fld_d"]);
  assert.ok((await listed(raw, "usr_owner")).includes("fld_d"));
});

test("a revoke folded between two shares, and one written with plain SQL, are acted on by the next share, whatever the copy of the resources holds", async () => {
  const raw = fresh("reuse-revoke");
  seed(raw);
  await shareTo(raw, "fld_a", "usr_noor");
  await shareTo(raw, "fld_b", "usr_noor");
  sync(ctxOf(raw), { events: [ev("grant.revoked", { grantId: "gr_grp", resource: { type: "folder", id: "fld_1" } })] });
  await shareTo(raw, "fld_c", "usr_noor");
  assert.ok(!(await listed(raw, "usr_mia")).includes("fld_1"), "mia lost the folder the group had");
  assert.equal(mine(raw, "usr_mia", "fld_1"), 0);
  raw.run('DELETE FROM access_grants WHERE "subjectId" = ? AND "resourceId" = ?', "usr_noor", "fld_a");
  await shareTo(raw, "fld_d2", "usr_noor").catch(() => undefined);
  await unshareFrom(raw, "fld_b", "usr_noor");
  assert.equal(keptBaseCheck(ctxOf(raw, "usr_owner"))?.same, true);
  assert.ok(!(await listed(raw, "usr_noor")).includes("fld_b"), "an unshare after the changes removes the folder");
});

test("more changes than the log keeps between two shares: the copy is made whole and is right", async () => {
  const raw = fresh("reuse-overflow");
  seed(raw);
  await shareTo(raw, "fld_a", "usr_noor");
  await shareTo(raw, "fld_b", "usr_noor");
  const many: LogEvent[] = [];
  for (let i = 0; i < 5000; i++) many.push(res(`rec_x${i}`, "record", "contact", 0, "usr_owner"));
  sync(ctxOf(raw), { events: many });
  const copied = shareKept.baseCopied;
  await shareTo(raw, "fld_c", "usr_noor");
  assert.ok(shareKept.baseCopied > copied, "the log did not reach back: whole copy");
  const check = keptBaseCheck(ctxOf(raw, "usr_owner"));
  assert.equal(check?.same, true);
  assert.ok((check?.size ?? 0) >= 5000);
  assert.deepEqual(await listed(raw, "usr_noor"), ["fld_a", "fld_b", "fld_c"]);
});
