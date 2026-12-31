// The parts of backups that destroy something or weaken it: delete, restore and turning encryption off. One press never does any of them.
import test from "node:test";
import assert from "node:assert/strict";
import { mount } from "./index.ts";
import { maps } from "./live.ts";
import { fakeCtx, fakeEl, flush, press, words } from "./test-dom.ts";

const AT = Date.UTC(2026, 11, 28, 20, 0);
const SET = { target: { kind: "local", path: "/srv/backups" }, schedule: "0 3 * * *", enabled: true, encrypted: true, lastBackupAt: AT };
const ROW = { backupId: "bkp_1", at: AT, sizeBytes: 12_400_000, seq: 9, kind: "scheduled", verified: true, target: "local" };
const ROW2 = { ...ROW, backupId: "bkp_2", at: AT - 86_400_000, sizeBytes: 2_000_000 };
const PREVIEW = { fromSeq: 9, toSeq: 40, tombstones: 2, downtimeSeconds: 6 };
const BASE = { "settings.backup-config": SET, "settings.backups": { backups: [ROW, ROW2] }, "settings.backup-encrypt-now": { row: { value: true } }, "settings.backup-preview": PREVIEW };

async function storage(over: Record<string, unknown> = {}, act: (a: string, input: unknown) => unknown = () => ({ deleted: true, runId: "run_1" })) {
  const el = fakeEl();
  const k = fakeCtx({ ...BASE, ...over }, { view: "settings", start: ["still", "page=storage"] });
  k.ctx.data.act = async (a: string, input?: unknown) => { k.acts.push({ a, input }); return act(a, input); };
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  const go = async (what: string, nth = 0) => { press(el, what, nth); await flush(); await flush(); };
  return { el, k, go };
}

test("Delete asks first and says what will be gone; one press, or two, deletes nothing", async () => {
  const { el, k, go } = await storage();
  await go("Delete");
  await go("Delete");
  assert.equal(k.acts.length, 0);
  const t = words(el);
  assert.ok(/Delete the backup from [^?]+, 12 MB\?/.test(t), t);
  assert.ok(t.includes("It is removed from where it is kept. You will not be able to restore it. This can not be undone."), t);
  await go("Keep it");
  assert.equal(k.acts.length, 0);
  assert.ok(!words(el).includes("This can not be undone."), words(el));
});

test("saying yes deletes that backup only", async () => {
  const { el, k, go } = await storage();
  await go("Delete", 1);
  await go("Delete this backup");
  assert.deepEqual(k.acts, [{ a: "settings.backup-delete", input: { backupId: "bkp_2" } }]);
  assert.ok(words(el).includes("Backup deleted."), words(el));
});

test("a delete the server did not do is never called done", async () => {
  const { el, go } = await storage({}, () => ({ deleted: false }));
  await go("Delete");
  await go("Delete this backup");
  assert.ok(words(el).includes("The backup was not deleted."), words(el));
  assert.ok(!words(el).includes("Backup deleted."), words(el));
});

test("Restore shows what will happen first, and one press restores nothing", async () => {
  const { el, k, go } = await storage();
  await go("Restore");
  await go("Restore");
  assert.equal(k.acts.length, 0);
  const t = words(el);
  for (const s of ["Restore the backup from", "Everything in this workspace goes back to how it was then. Anything added or changed since then is removed.", "A fresh backup is made first, so you can come back.", "What was erased since then stays erased.", "The workspace is closed for about 6 seconds."]) assert.ok(t.includes(s), `${s} :: ${t}`);
  await go("Keep things as they are");
  assert.equal(k.acts.length, 0);
  assert.ok(!words(el).includes("goes back to how it was"), words(el));
});

test("saying yes restores that backup with the confirmation the server insists on", async () => {
  const { el, k, go } = await storage();
  await go("Restore", 1);
  await go("Restore this backup");
  assert.deepEqual(k.acts, [{ a: "settings.backup-restore", input: { backupId: "bkp_2", confirm: true } }]);
  assert.ok(words(el).includes("Restore requested. It takes effect when the server restarts."), words(el));
});

test("with no answer about what restoring would do, there is nothing to say yes to", async () => {
  const { el, k, go } = await storage({ "settings.backup-preview": () => { throw new Error("no"); } });
  await go("Restore");
  assert.ok(words(el).includes("Could not work out what restoring this would do, so nothing can be restored. Try again."), words(el));
  assert.ok(!words(el).includes("Restore this backup"), words(el));
  assert.equal(k.acts.length, 0);
});

test("a late answer about an earlier choice never becomes the one to say yes to", async () => {
  const wait = new Map<string, (v: unknown) => void>();
  const { el, k, go } = await storage({ "settings.backup-preview": (i: { backupId: string }) => new Promise((r) => wait.set(i.backupId, r)) });
  await go("Restore");
  assert.ok(!words(el).includes("Restore this backup"), words(el));
  await go("Restore", 1);
  wait.get("bkp_2")!({ ...PREVIEW, downtimeSeconds: 7 });
  await flush();
  wait.get("bkp_1")!(PREVIEW);
  await flush();
  assert.ok(words(el).includes("about 7 seconds"), words(el));
  await go("Restore this backup");
  assert.deepEqual(k.acts.map((a) => (a.input as { backupId: string }).backupId), ["bkp_2"]);
});

test("a restore or delete that waits for a yes says so", async () => {
  for (const [first, yes] of [["Restore", "Restore this backup"], ["Delete", "Delete this backup"]] as const) {
    const { el, go } = await storage({}, () => ({ status: "held" }));
    await go(first);
    await go(yes);
    assert.ok(words(el).includes("Waiting for approval."), words(el));
    assert.ok(!words(el).includes("Restore requested.") && !words(el).includes("Backup deleted."), words(el));
  }
});

test("turning encryption off asks first; turning it on does not", async () => {
  const off = await storage();
  await off.go("Turn encryption off");
  assert.equal(off.k.acts.length, 0);
  assert.ok(words(off.el).includes("Turn encryption off for backups made from now on? Anyone who can reach the place they are kept could read those copies. Backups already made stay as they are."), words(off.el));
  await off.go("Keep it on");
  assert.equal(off.k.acts.length, 0);
  await off.go("Turn encryption off");
  await off.go("Turn it off");
  assert.deepEqual(off.k.acts, [{ a: "settings.backup-encrypt", input: { key: "backup.encrypt", value: false } }]);

  const on = await storage({ "settings.backup-encrypt-now": { row: { value: false } } });
  assert.ok(words(on.el).includes("They are not encrypted."), words(on.el));
  await on.go("Turn encryption on");
  assert.deepEqual(on.k.acts, [{ a: "settings.backup-encrypt", input: { key: "backup.encrypt", value: true } }]);
});

test("a person who may not read the encryption setting is offered no switch", async () => {
  const { el } = await storage({ "settings.backup-encrypt-now": null });
  assert.ok(words(el).includes("They are encrypted."), words(el));
  assert.ok(!words(el).includes("Turn encryption"), words(el));
});

test("older backups can be brought into view", async () => {
  const { el, go } = await storage({ "settings.backups": (i: { limit?: number }) => (i?.limit ? { backups: [ROW, ROW2] } : { backups: [ROW], next: "c" }) });
  await go("Show older backups");
  assert.ok(words(el).includes("2 MB"), words(el));
  assert.ok(!words(el).includes("Show older backups"), words(el));
});

test("restore, delete and encryption go through their capabilities", () => {
  assert.equal(maps.get?.["settings.backup-preview"]?.cap, "backup.restore_preview");
  assert.equal(maps.get?.["settings.backup-encrypt-now"]?.cap, "settings.get");
  assert.equal(maps.act?.["settings.backup-restore"]?.cap, "backup.restore");
  assert.equal(maps.act?.["settings.backup-delete"]?.cap, "backup.delete");
  assert.equal(maps.act?.["settings.backup-encrypt"]?.cap, "settings.set_space");
  assert.deepEqual(maps.get?.["settings.backups"]?.input?.({ limit: 25 }, undefined as never, undefined as never), { limit: 25 });
});
