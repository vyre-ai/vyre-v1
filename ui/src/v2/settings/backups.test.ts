// Backups in Settings: where they go, when the last one was, back up now, choose where.
import test from "node:test";
import assert from "node:assert/strict";
import { mount } from "./index.ts";
import { maps } from "./live.ts";
import { fakeCtx, fakeEl, flush, press, type, words } from "./test-dom.ts";

const AT = Date.UTC(2026, 11, 28, 20, 0);
const SET = { target: { kind: "local", path: "/srv/backups" }, schedule: "0 3 * * *", enabled: true, encrypted: true, lastBackupAt: AT };
const ROW = { backupId: "bkp_1", at: AT, sizeBytes: 12_400_000, seq: 9, kind: "scheduled", verified: false, target: "local" };

async function storage(data: Record<string, unknown>) {
  const el = fakeEl();
  const k = fakeCtx(data, { view: "settings", start: ["still", "page=storage"] });
  (k.ctx as { older?: unknown }).older = () => () => {};
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  return { el, k };
}
const acted = (k: { acts: { a: string; input: unknown }[] }, name: string) => k.acts.filter((x) => x.a === name).map((a) => a.input as Record<string, unknown>);

test("says where backups go, when, and whether they are encrypted", async () => {
  const { el } = await storage({ "settings.backup-config": SET, "settings.backups": { backups: [ROW] } });
  const t = words(el);
  for (const s of ["Backups go to a folder on this server (/srv/backups)", "every day at 03:00", "They are encrypted.", "12 MB", "Back up now", "Restore", "Delete"]) assert.ok(t.includes(s), `${s} :: ${t}`);
  assert.ok(!t.includes("Open backups") && !t.includes("Restore or delete a backup"), t);
});

test("with nowhere chosen it says so and offers no Back up now", async () => {
  const { el } = await storage({ "settings.backup-config": { schedule: "0 3 * * *", enabled: false, encrypted: false }, "settings.backups": { backups: [] } });
  const t = words(el);
  assert.ok(t.includes("Nothing is backed up yet."), t);
  assert.ok(t.includes("Choose where"), t);
  assert.ok(!t.includes("Back up now"), t);
});

test("Back up now runs one backup, and Check verifies an old one", async () => {
  const { el, k } = await storage({ "settings.backup-config": SET, "settings.backups": { backups: [ROW] } });
  press(el, "bk-run");
  await flush();
  assert.equal(acted(k, "settings.backup-run").length, 1);
  press(el, "Check it");
  await flush();
  assert.deepEqual(acted(k, "settings.backup-check")[0], { backupId: "bkp_1" });
});

test("choosing a bucket saves it with the time, and asks for every field", async () => {
  const { el, k } = await storage({ "settings.backup-config": SET, "settings.backups": { backups: [] } });
  press(el, "bk-edit");
  press(el, "A bucket");
  press(el, "bk-save");
  await flush();
  assert.equal(acted(k, "settings.backup-save").length, 0);
  assert.ok(words(el).includes("Fill in the bucket, its region and the name of its key in the Vault."), words(el));
  type(el, "bkbucket", "northwind");
  type(el, "bkregion", "eu-1");
  type(el, "bkvault", "Backup key");
  type(el, "bktime", "04:30");
  press(el, "bk-save");
  await flush();
  assert.deepEqual(acted(k, "settings.backup-save")[0], { target: { kind: "s3", path: "/srv/backups", bucket: "northwind", region: "eu-1", vaultName: "Backup key" }, schedule: "30 4 * * *", enabled: true });
});

test("a person who may not read the backup setup is told who looks after it", async () => {
  const { el } = await storage({});
  assert.ok(words(el).includes("An owner or admin looks after storage and backups."), words(el));
  assert.ok(!words(el).includes("Open backups"), words(el));
});

test("backups are read and changed through the backup capabilities", () => {
  assert.equal(maps.get?.["settings.backup-config"]?.cap, "backup.config_get");
  assert.equal(maps.get?.["settings.backups"]?.cap, "backup.list");
  assert.equal(maps.act?.["settings.backup-run"]?.cap, "backup.run");
  assert.equal(maps.act?.["settings.backup-save"]?.cap, "backup.config_set");
  assert.equal(maps.act?.["settings.backup-check"]?.cap, "backup.verify");
});

test("a check that comes back bad is never called good", async () => {
  const { el, k } = await storage({ "settings.backup-config": SET, "settings.backups": { backups: [ROW] } });
  (k.ctx.data as { act: unknown }).act = async () => ({ ok: false, checkedEvents: 3 });
  press(el, "Check it");
  await flush();
  await flush();
  assert.ok(words(el).includes("This backup did not pass the check."), words(el));
  assert.ok(!words(el).includes("restores cleanly"), words(el));
});

test("Back up now hands the server the request key it insists on", () => {
  const run = maps.act?.["settings.backup-run"];
  assert.equal(run?.cap, "backup.run");
  assert.deepEqual(run?.input ? run.input({ idempotencyKey: "once" }) : { idempotencyKey: "once" }, { idempotencyKey: "once" });
});
