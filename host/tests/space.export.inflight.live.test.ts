import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { bootCore, CORE_SPACE } from "../../fixtures/seed/core/index.ts";
import { startDaemon } from "../src/daemon/daemon.ts";
import { loadConfig } from "../src/daemon/config.ts";
import { fakePlatform } from "../src/platform/index.ts";
function unzip(bytes: Buffer): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  let at = 0;
  while (at + 30 <= bytes.length && bytes.readUInt32LE(at) === 0x04034b50) {
    assert.equal(bytes.readUInt16LE(at + 8), 0);
    const size = bytes.readUInt32LE(at + 18),
      nameLength = bytes.readUInt16LE(at + 26),
      extra = bytes.readUInt16LE(at + 28),
      name = bytes.subarray(at + 30, at + 30 + nameLength).toString(),
      start = at + 30 + nameLength + extra;
    out.set(name, bytes.subarray(start, start + size));
    at = start + size;
  }
  return out;
}
test("HTTP export refuses a mutation already active before its baseline in both DB and log phases", async () => {
  const core = bootCore(),
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-export-inflight-"));
  core.store.db.exec("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode = DELETE");
  fs.copyFileSync(core.file, path.join(dir, "events.db"));
  core.close();
  let enter = () => {},
    write = () => {},
    written = () => {},
    finish = () => {};
  const entered = new Promise<void>((resolve) => {
      enter = resolve;
    }),
    writeGate = new Promise<void>((resolve) => {
      write = resolve;
    }),
    dbWritten = new Promise<void>((resolve) => {
      written = resolve;
    }),
    finishGate = new Promise<void>((resolve) => {
      finish = resolve;
    });
  const d = await startDaemon({
    config: loadConfig(["--data-dir", dir, "--port", "0"], {}, "1.2.3"),
    platform: fakePlatform({ os: "linux", hostname: "export-inflight", free: 80e9 }),
    fetch: () =>
      Promise.resolve({ ok: true, status: 200, headers: { get: () => null }, text: () => Promise.resolve("{}") }),
    session: () => ({ space: CORE_SPACE, principal: { kind: "person", id: "usr_olivia" }, device: "export-inflight" }),
    extra: {
      handlers: {
        "settings.set_space": async (ctx) => {
          enter();
          await writeGate;
          ctx.db.run(
            "INSERT OR REPLACE INTO settings_value (setting,scope,person,value,changed_by,updated_at) VALUES (?,?,?,?,?,?)",
            "backup.encrypt",
            "space",
            "",
            "false",
            ctx.principal.id,
            ctx.now(),
          );
          written();
          await finishGate;
          ctx.emit("settings.changed" as never, "entity/backup.encrypt", {
            key: "backup.encrypt",
            scope: "space",
            person: ctx.principal.id,
            before: true,
            after: false,
            by: ctx.principal.id,
          });
          return {
            row: ((await ctx.call("settings.get" as never, { key: "backup.encrypt" })) as any).row,
            previous: true,
          };
        },
      },
    },
    intervals: { fast: 3600000, slow: 3600000, encryption: 3600000, commands: 3600000, hooks: 3600000 },
  });
  const request = async (cap: string, input: any): Promise<any> => {
    const response = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
      method: "POST",
      headers: { authorization: "Bearer fixture-owner", "content-type": "application/json" },
      body: JSON.stringify(input),
    });
    return { status: response.status, ...((await response.json()) as any) };
  };
  let pending: Promise<any> | undefined;
  try {
    pending = request("settings.set_space", { key: "backup.encrypt", value: false });
    await entered;
    write();
    await dbWritten;
    const after = await request("backup.export_start", { idempotencyKey: "inflight-before-log" });
    assert.equal(after.status, 422, JSON.stringify(after));
    assert.equal(d.db!.all("SELECT * FROM host_owner_archive").length, 0);
    finish();
    assert.equal((await pending).status, 200);
    const complete = await request("backup.export_start", { idempotencyKey: "inflight-completed" });
    assert.equal(complete.status, 200, JSON.stringify(complete));
    const ready = await request("backup.export_status", { runId: complete.data.runId });
    assert.equal(ready.status, 200);
    const bytes = await request("files.read", { fileId: ready.data.fileId, as: "base64" });
    const entries = unzip(Buffer.from(bytes.data.base64, "base64"));
    assert.equal(
      JSON.parse(entries.get("settings.json")!.toString()).find((row: any) => row.key === "backup.encrypt").value,
      false,
    );
  } finally {
    write();
    finish();
    await pending?.catch(() => undefined);
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
