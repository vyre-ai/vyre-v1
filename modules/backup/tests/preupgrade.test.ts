// The copy a newer release makes of the data before it first opens an older Space is listed beside the backups, and an admin can delete it (m1-migrate, M-2).
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { world } from "../fixtures/world.ts";
import { configureBackup, handlers } from "../handlers/index.ts";
import type { BackupCtx } from "../handlers/run.ts";

type Fn = (ctx: BackupCtx, input: never) => Promise<unknown>;
const call = (name: string, ctx: BackupCtx, input: unknown): Promise<unknown> => (handlers as unknown as Record<string, Fn>)[name]!(ctx, input as never);
afterEach(() => configureBackup(null));

function withCopies(names: string[]) {
  const w = world();
  const have = new Set(names);
  w.drivers.preUpgrade = {
    list: () => [...have].map((name, i) => ({ name, at: 1_760_000_000_000 + i, sizeBytes: 4096 })),
    remove: (name) => have.delete(name),
  };
  configureBackup(w.drivers);
  return { w, have };
}
type Row = { backupId: string; kind: string; target: string };

test("the pre-upgrade copy is in backup.list with a plain line on when it goes", async () => {
  const { w } = withCopies(["pre-upgrade-format-1-to-2-20261217-120000"]);
  const rows = ((await call("backup.list", w.ctx, {})) as { backups: Row[] }).backups;
  const row = rows.find((r) => r.backupId.startsWith("bkp_preup_"));
  assert.ok(row, "listed");
  assert.equal(row.kind, "pre_update");
  assert.match(row.target, /30 days or when someone is erased/);
});

test("an admin can delete it, and an id that is not a copy is not found", async () => {
  const { w, have } = withCopies(["pre-upgrade-format-1-to-2-20261217-120000"]);
  const id = ((await call("backup.list", w.ctx, {})) as { backups: Row[] }).backups.find((r) => r.backupId.startsWith("bkp_preup_"))!.backupId;
  assert.deepEqual(await call("backup.delete", w.ctx, { backupId: id }).catch(() => null), { deleted: true });
  assert.equal(have.size, 0);
  assert.equal(((await call("backup.list", w.ctx, {})) as { backups: Row[] }).backups.some((r) => r.backupId.startsWith("bkp_preup_")), false);
  await assert.rejects(call("backup.delete", w.ctx, { backupId: "bkp_preup_not_there" }));
});

test("a server with no copy lists what it did before", async () => {
  const w = world();
  configureBackup(w.drivers);
  const rows = ((await call("backup.list", w.ctx, {})) as { backups: Row[] }).backups;
  assert.ok(!rows.some((r) => r.backupId.startsWith("bkp_preup_")));
});
