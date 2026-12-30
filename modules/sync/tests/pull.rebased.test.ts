// After a field is purged, the old entries of a record are emptied and the whole row is written again (record.rebased). A rebuild of the change feed from the log must still give that record to a new device.
import test from "node:test";
import assert from "node:assert/strict";
import { mintRecordId } from "../../../lib/ids.ts";
import type { PullCtx } from "../handlers/index.ts";
import { openSync } from "../impl.ts";
import { ADA, CONTACT_TYPE, NOW, buildAccess } from "../fixtures/world.ts";

const TRACE = "5ea1".repeat(8);
const ctx = (device: string): PullCtx => ({ trace: { traceId: TRACE }, principal: ADA, deviceId: device, deviceClass: "desktop" });

async function setup() {
  const access = buildAccess();
  const s = openSync({ access: () => access, clock: () => NOW });
  await s.store.define({ add_types: [CONTACT_TYPE] });
  const id = mintRecordId();
  const made = await s.store.create("contact", id, { name: "First", phone: "1", region: "eu", owner: ADA });
  const lastSeq = () => s.host.tx.get<{ seq: number }>("SELECT max(seq) AS seq FROM sync_changes")!.seq;
  /** What a purge appends: the row as it is now. */
  const rebase = () => {
    const r = s.host.tx.get<{ data: string; version: number; created_at: number; updated_at: number; deleted_at: number | null }>("SELECT data, version, created_at, updated_at, deleted_at FROM rt_contact WHERE id = ?", id)!;
    s.host.append({ type: "record.rebased", sv: 1, trace_id: TRACE, actor: "svc_records", vis: "space", entity: "contact", entity_id: id, payload: { type: "contact", id, ...r, data: JSON.parse(r.data) as Record<string, unknown> } });
  };
  const fresh = async (device: string) => (await s.handlers["sync.pull"](ctx(device), { cursor: 0, epoch: 0 })).changes;
  const row = () => s.host.tx.get<{ deleted: number; fields: string }>("SELECT deleted, fields FROM sync_rows WHERE id = ?", id);
  const value = (field: string) => (JSON.parse(row()!.fields) as Record<string, { v: unknown }>)[field]?.v;
  return { s, id, made, lastSeq, rebase, fresh, row, value };
}

test("a rebuild keeps a record whose first entry was emptied by a purge", async () => {
  const t = await setup();
  t.s.host.store.erase(t.lastSeq());
  t.rebase();
  t.s.host.rebuild("sync.changes");
  assert.equal((await t.fresh("new")).length, 1);
  assert.equal(t.value("name"), "First");
  t.s.host.close();
});

test("a rebuild takes the later values when only the later entry was emptied", async () => {
  const t = await setup();
  await t.s.store.update("contact", t.id, { name: "Second", phone: null }, t.made.version);
  t.s.host.store.erase(t.lastSeq());
  t.rebase();
  t.s.host.rebuild("sync.changes");
  assert.equal(t.value("name"), "Second");
  assert.equal(t.value("phone") ?? null, null, "a cleared value does not come back");
  t.s.host.close();
});

test("a rebuild keeps a removed record removed", async () => {
  const t = await setup();
  const first = t.lastSeq();
  await t.s.store.remove("contact", t.id, t.made.version);
  t.s.host.store.erase(first);
  t.rebase();
  t.s.host.rebuild("sync.changes");
  assert.equal(t.row()?.deleted, 1);
  t.s.host.close();
});

test("writing the row again tells devices nothing new", async () => {
  const t = await setup();
  const before = await t.s.handlers["sync.pull"](ctx("d"), { cursor: 0, epoch: 0 });
  t.rebase();
  const after = await t.s.handlers["sync.pull"](ctx("d"), { cursor: before.next, epoch: before.epoch });
  assert.deepEqual(after.changes, []);
  t.s.host.close();
});

test("a rebuild keeps who a record belongs to", async () => {
  const t = await setup();
  t.s.host.store.erase(t.lastSeq());
  t.rebase();
  t.s.host.rebuild("sync.changes");
  assert.equal(t.s.host.tx.get<{ owner_id: string }>("SELECT owner_id FROM sync_rows WHERE id = ?", t.id)?.owner_id, ADA);
  t.s.host.close();
});

test("writing the row again never puts plain values over a sealed record", async () => {
  const t = await setup();
  const sealed = JSON.stringify({ $sealed: { v: "cipher", hlc: "h", actor: ADA, seq: 1 } });
  t.s.host.tx.run("UPDATE sync_rows SET enc = 2, fields = ? WHERE id = ?", sealed, t.id);
  t.rebase();
  assert.equal(t.row()?.fields, sealed);
  t.s.host.close();
});
